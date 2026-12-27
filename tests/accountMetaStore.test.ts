// The names and pauses of saved logins in main: saved per login, read back after a restart, never a login's own record, and the IPC that windows use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { setup, chatgptAuth } from './support/electron-accounts.ts';

const require = createRequire(import.meta.url);
const { AccountMeta, accountMetaFor } = require('../electron/identity/accountMeta.cjs');
const ipcModule = require('../electron/app/ipc/accountMeta.cjs');
const { metaKey } = require('../shared/accountMeta.mjs');
const { UsageHistory } = require('../electron/identity/usageHistory.cjs');
const { claimSlot, moveNotes } = require('../electron/identity/contract/loginNotes.cjs');
const { seriesKey } = require('../shared/usageHistory.mjs');

const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), 'account-meta-'));

test('a name and a pause are kept, read back after a restart, and dropped once they say nothing', () => {
  const file = path.join(folder(), 'meta.json');
  const meta = new AccountMeta({ file });
  assert.deepEqual(meta.list(), {});
  meta.set('claude', 'b', { name: ' Work ' });
  meta.set('codex', 'b', { paused: true });
  assert.equal(meta.get('claude', 'b')?.name, 'Work');
  assert.equal(meta.paused('claude', 'b'), false);
  assert.equal(meta.paused('codex', 'b'), true);
  assert.equal(meta.pausedKey(metaKey('codex', 'b')), true);
  assert.equal(meta.pausedKey(metaKey('claude', 'b')), false);
  // after a restart
  const again = new AccountMeta({ file });
  assert.deepEqual(again.list(), { [metaKey('claude', 'b')]: { name: 'Work' }, [metaKey('codex', 'b')]: { paused: true } });
  assert.deepEqual(again.set('claude', 'b', { name: '' }), { [metaKey('codex', 'b')]: { paused: true } });
  assert.deepEqual(again.set('codex', 'b', { paused: false }), {});
});

test('a login that is removed takes its notes with it', () => {
  const meta = new AccountMeta({ file: path.join(folder(), 'meta.json') });
  meta.set('claude', 'b', { paused: true });
  assert.deepEqual(meta.forget('claude', 'b'), {});
  assert.deepEqual(meta.forget('claude', 'b'), {});
});

test('a file in another shape, or with notes that say nothing, reads as nothing', () => {
  const dir = folder();
  const wrong = path.join(dir, 'wrong.json');
  fs.writeFileSync(wrong, JSON.stringify({ version: 9, entries: { x: { paused: true } } }));
  assert.deepEqual(new AccountMeta({ file: wrong }).list(), {});
  const mixed = path.join(dir, 'mixed.json');
  const owners = { [metaKey('claude', 'default')]: 7 };
  fs.writeFileSync(mixed, JSON.stringify({ version: 1, entries: { a: { paused: true }, b: { name: '' }, c: 'no' }, owners }));
  assert.deepEqual(new AccountMeta({ file: mixed }).list(), { a: { paused: true } });
  assert.equal(new AccountMeta({ file: mixed }).claim('claude', 'default', 'me'), false, 'an owner that is no digest was nobody');
  const broken = path.join(dir, 'broken.json');
  fs.writeFileSync(broken, '{not json');
  assert.deepEqual(new AccountMeta({ file: broken }).list(), {});
});

test('a change that cannot be written is undone and refused, so a name never shows what the next start would lose', () => {
  const failing = {
    ...fs,
    writeFileSync: () => {
      throw new Error('disk full');
    },
  } as never;
  const meta = new AccountMeta({ file: path.join(folder(), 'meta.json'), io: failing });
  const told: unknown[] = [];
  meta.onChange = (list) => told.push(list);
  assert.throws(() => meta.set('claude', 'b', { name: 'Work' }), /disk full/);
  assert.deepEqual(meta.list(), {});
  assert.deepEqual(told, []);
  // an entry that was there comes back as it was
  const file = path.join(folder(), 'kept.json');
  const kept = new AccountMeta({ file });
  kept.set('claude', 'b', { name: 'Home' });
  kept.io = failing;
  assert.throws(() => kept.set('claude', 'b', { name: 'Work', paused: true }), /disk full/);
  assert.deepEqual(kept.list(), { [metaKey('claude', 'b')]: { name: 'Home' } });
  // forgetting a removed login still holds for this run when the file cannot be written
  assert.deepEqual(kept.forget('claude', 'b'), {});
});

test('every change, and a removed login, is told to whoever listens', () => {
  const meta = new AccountMeta({ file: path.join(folder(), 'meta.json') });
  const told: unknown[] = [];
  meta.onChange = (list) => told.push(Object.keys(list).length);
  meta.set('claude', 'b', { name: 'Work' });
  meta.forget('claude', 'b');
  // nothing to forget, nothing to tell
  meta.forget('claude', 'b');
  assert.deepEqual(told, [1, 0]);
  // a new record of the same login takes the notes over
  meta.set('claude', 'b', { paused: true });
  meta.move('claude', 'b', 'c');
  assert.deepEqual([told, meta.list()], [[1, 0, 1, 1], { [metaKey('claude', 'c')]: { paused: true } }]);
});

test('one store serves a data folder, so the pools, the order and the IPC read the same notes', () => {
  const dir = folder();
  assert.equal(accountMetaFor(dir), accountMetaFor(dir));
  assert.notEqual(accountMetaFor(dir), accountMetaFor(folder()));
});

test('windows list and change notes, and read the usage history, over IPC, for the two harnesses with saved logins only', async () => {
  const dir = folder();
  const handlers = new Map<string, (...a: any[]) => any>();
  const broadcast: unknown[][] = [];
  ipcModule.register(
    { handle: (c: string, f: any) => void handlers.set(c, f) },
    { app: { getPath: () => dir }, broadcastAll: (...a: unknown[]) => void broadcast.push(a) },
  );
  const call = (c: string, ...a: unknown[]) => handlers.get(c)!({}, ...a);
  assert.deepEqual(await call('accountMeta:list'), {});
  const set = await call('accountMeta:set', 'claude', 'b', { name: 'Work', paused: true, other: 1 });
  assert.deepEqual(set, { [metaKey('claude', 'b')]: { name: 'Work', paused: true } });
  assert.deepEqual(await call('accountMeta:set', 'claude', 'b', { paused: false }), { [metaKey('claude', 'b')]: { name: 'Work' } });
  assert.deepEqual(await call('accountMeta:set', 'claude', 'b', null), { [metaKey('claude', 'b')]: { name: 'Work' } });
  assert.deepEqual(broadcast.at(-1), ['accountMeta:changed', { [metaKey('claude', 'b')]: { name: 'Work' } }]);
  assert.deepEqual(await call('usageHistory:list'), {});
  assert.throws(() => call('accountMeta:set', 'gemini', 'b', {}), /Unknown login/);
  assert.throws(() => call('accountMeta:set', 'claude', '', {}), /Unknown login/);
  // a file that cannot be written is refused in a sentence of its own, with no path in it, and the notes stay as they were
  fs.rmSync(path.join(dir, 'account-meta.json'));
  fs.mkdirSync(path.join(dir, 'account-meta.json'));
  assert.throws(
    () => call('accountMeta:set', 'claude', 'b', { name: 'Home' }),
    (error: Error) => error.message === "it couldn't be saved on this computer",
  );
  assert.deepEqual(await call('accountMeta:list'), { [metaKey('claude', 'b')]: { name: 'Work' } });
});

test('the window-side types of the bridge are a module of their own', async () => {
  // types only: it loads and declares nothing a window could call, and a rename of the file breaks this test
  const loaded: Record<string, unknown> = await import('../src/lib/native/accountMeta.ts');
  assert.equal(typeof loaded, 'object');
});

test('the slot of the CLI\u2019s own login keeps its notes and history only while the same account holds it', () => {
  const file = path.join(folder(), 'meta.json');
  const meta = new AccountMeta({ file });
  const history = new UsageHistory({ file: path.join(folder(), 'h.json') });
  const told: unknown[] = [];
  const read = () => history.record('claude', 'default', [{ label: '5h', usedPercent: 40 }], Date.now());
  meta.set('claude', 'default', { name: 'Work', paused: true });
  read();
  // the first account seen there is the one the notes were for
  claimSlot(meta, history, 'claude', 'default', 'uuid-a');
  meta.onChange = (list: unknown) => told.push(list);
  // signed out for a while and back, also after a restart: the same account
  claimSlot(new AccountMeta({ file }), history, 'claude', 'default', 'uuid-a');
  assert.equal(new AccountMeta({ file }).get('claude', 'default')?.name, 'Work');
  assert.equal(Object.keys(history.list()).length, 1);
  assert.equal(fs.readFileSync(file, 'utf8').includes('uuid-a'), false, 'only a digest of the account is kept');
  claimSlot(meta, history, 'claude', 'default', 'uuid-b');
  assert.equal(meta.get('claude', 'default'), null);
  assert.deepEqual(history.list(), {});
  assert.deepEqual(told, [{}]);
  // a slot with readings and no notes loses the readings too, and tells no one of notes
  read();
  claimSlot(meta, history, 'claude', 'default', 'uuid-c');
  assert.deepEqual(history.list(), {});
  assert.equal(told.length, 1);
  // no stores yet: nothing to drop
  claimSlot(null, null, 'claude', 'default', 'uuid-d');
});

test('notes and history move to the new record of the same account, and a file that cannot be written holds them', () => {
  const meta = new AccountMeta({ file: path.join(folder(), 'meta.json') });
  const history = new UsageHistory({ file: path.join(folder(), 'h.json') });
  meta.set('claude', 'old', { name: 'Work', paused: true });
  meta.set('claude', 'new', { name: 'Newer' });
  history.record('claude', 'old', [{ label: '5h', usedPercent: 40 }], Date.now());
  meta.write = () => {
    throw new Error('read only');
  };
  moveNotes(meta, history, 'claude', 'old', 'new');
  assert.deepEqual(meta.list(), { [metaKey('claude', 'new')]: { name: 'Newer', paused: true } });
  assert.deepEqual(Object.keys(history.list()), [seriesKey('claude', 'new', '5h')]);
  // nothing said of the old one, and no stores: nothing happens
  moveNotes(meta, history, 'claude', 'gone', 'new');
  moveNotes(null, null, 'claude', 'old', 'new');
  assert.equal(Object.keys(meta.list()).length, 1);
});

test('another ChatGPT account behind the CLI\u2019s own Codex login takes none of the last one\u2019s notes; a key or a sign-out changes nothing', (t) => {
  const { a, codexHome } = setup(t);
  const auth = path.join(codexHome, 'auth.json');
  a.meta = new AccountMeta({ file: path.join(folder(), 'meta.json') });
  a.syncDefault();
  a.meta.set('codex', 'default', { name: 'Work' });
  fs.rmSync(auth);
  a.syncDefault();
  fs.writeFileSync(auth, JSON.stringify({ OPENAI_API_KEY: 'sk-made-up' }));
  a.syncDefault();
  chatgptAuth(codexHome, 'a@example.com', 'acct-default');
  a.syncDefault();
  assert.equal(a.meta.get('codex', 'default')?.name, 'Work');
  chatgptAuth(codexHome, 'other@example.com', 'acct-other');
  a.syncDefault();
  assert.equal(a.meta.get('codex', 'default'), null);
});
