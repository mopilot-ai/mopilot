// Molly's service branches: a default error sink, a generic store failure, a bot made with no input or ids, the page while closing, concurrent ticks, and waits with defaults.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');
const { createStore } = require('../electron/molly/store/index.cjs');
const { migrate } = require('../electron/molly/store/migrations.cjs');
const { createMolly } = require('../electron/molly/service.cjs');

let seq = 0;
function world({
  enabled = (): boolean => true,
  openFail = null as any,
  prefs = null as any,
  noIds = false,
  send = null as any,
  chats = true,
} = {}) {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const store = createStore({ db, now: () => 10_000, newId: () => `id-${++seq}` });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'molly-cov-'));
  const records = new Map<string, any>();
  const chatStore = chats
    ? {
        records,
        isDeleted: () => false,
        get: (id: string) => records.get(id) ?? null,
        record: (id: string) => records.get(id) ?? null,
        patchMeta(id: string, patch: any) {
          const rec = records.get(id) ?? { segments: [{ kind: 'codex', nativeId: id }], updatedAt: 1, meta: {} };
          records.set(id, { ...rec, meta: { ...rec.meta, ...patch }, updatedAt: 1 });
          return true;
        },
      }
    : { records: undefined, get: () => null, record: () => null, patchMeta: () => true, isDeleted: () => false };
  const errors: any[] = [];
  const service = createMolly({
    enabled,
    openStore: () => {
      if (openFail) throw openFail;
      return store;
    },
    dir: root,
    root,
    chats: chatStore,
    chatStarter: {
      startCodex(cwd: string, _wt: any, o: any) {
        const id = `c-${++seq}`;
        chatStore.patchMeta(id, o.meta);
        records.get(id)!.cwd = cwd;
        return id;
      },
    },
    controller: { state: { get: () => ({ turn: 'idle', queue: [] }) } },
    send:
      send ??
      (async (chatId: string, item: any) => {
        errors.push(['sent', chatId, item.id]);
        return { action: 'started' };
      }),
    prefs: () => prefs ?? { defaultHarness: 'codex', model: null, permission: undefined },
    broadcast: () => undefined,
    onError: (e: any) => errors.push(e),
    fsOps: fs,
    now: () => 10_000,
    ...(noIds ? {} : { newId: () => `id-${++seq}` }),
  });
  return { service, store, root, errors, records };
}

test('a default error sink and a generic store failure still report the page', () => {
  const failing = world({ openFail: new Error('boom') });
  assert.deepEqual(failing.service.state(), {
    ok: false,
    error: { code: 'failed', message: 'The bots database could not be opened.' },
  });
  assert.throws(
    () => failing.service.list(),
    (e: any) => e.code === 'failed' && e.message === 'The bots database could not be opened.',
  );
  fs.rmSync(failing.root, { recursive: true, force: true });
  // no onError given: a failure is recorded only as the page's state
  const bare = createMolly({
    enabled: () => true,
    openStore: () => {
      throw new Error('quiet');
    },
    dir: '/tmp',
    root: '/tmp',
    chats: { records: new Map(), get: () => null, record: () => null, patchMeta: () => true, isDeleted: () => false },
    chatStarter: {},
    controller: {},
    send: async () => ({}),
    prefs: () => ({}),
    broadcast: () => undefined,
    fsOps: fs,
  });
  assert.equal((bare.state() as any).error.message, 'The bots database could not be opened.', 'never the raw error');
});

test('a bot made without an id source, and deeper slug collisions', async () => {
  const w = world({ noIds: true });
  const first = w.service.createBot({ name: 'Molly' });
  assert.ok(first.id);
  const second = w.service.createBot({ name: 'Molly' });
  const third = w.service.createBot({ name: 'Molly' });
  assert.deepEqual([first.slug, second.slug, third.slug], ['molly', 'molly-2', 'molly-3']);
  assert.throws(() => w.service.createBot(), /needs a name/);
  await w.service.openChat(first.id, 'home');
  const suggestion = w.service.suggest(first.id, 'Idea');
  assert.ok(suggestion.id);
  const wait = w.service.addWait(first.id, { when: '10m', prompt: '' });
  const noPrompt = w.service.addWait(first.id, { when: '10m' });
  assert.equal(noPrompt.prompt, 'The wait you set is due.');
  assert.ok(wait.id);
  assert.equal(wait.prompt, 'The wait you set is due.');
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('a bot keeps the default permission and updates its purpose and snooze', () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly', permission: null });
  assert.equal(bot.permission, 'default');
  const changed = w.service.updateBot(bot.id, { purpose: '  Find   bugs ' });
  assert.equal(changed.purpose, 'Find bugs');
  const item = w.service.addItem(bot.id, { title: 'One' });
  assert.equal(w.service.updateItem(bot.id, item.number, { snoozedUntil: 123 }).snoozedUntil, 123);
  assert.equal(w.service.updateItem(bot.id, item.number, { snoozedUntil: Number.NaN }).snoozedUntil, null);
  assert.throws(() => w.service.closeItem(bot.id, 9), /No item #9/);
  assert.equal(w.service.state().ok, true);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('context is absent with the store off or a bot chat whose bot is gone', () => {
  const off = world({ enabled: () => false });
  assert.equal(off.service.context('c'), null);
  assert.deepEqual(off.service.state(), { ok: false, error: { code: 'off', message: 'Bots are off.' } });
  assert.throws(
    () => off.service.list(),
    (e: any) => e.code === 'off' && e.message === 'Bots are off.',
  );
  fs.rmSync(off.root, { recursive: true, force: true });
  const w = world();
  w.records.set('c', { segments: [{ kind: 'codex' }], meta: { bot: 'missing', botRole: 'home' } });
  assert.equal(w.service.context('c'), null);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('a tick while off does nothing, and a concurrent tick is skipped', async () => {
  const off = world({ enabled: () => false });
  await off.service.tick();
  fs.rmSync(off.root, { recursive: true, force: true });

  let release: any = null;
  let sends = 0;
  const w = world({
    send: () => {
      sends += 1;
      if (sends === 1) return Promise.resolve({ action: 'started' });
      return new Promise((resolve) => {
        release = resolve;
      });
    },
  });
  const bot = w.service.createBot({ name: 'Molly' });
  await w.service.openChat(bot.id, 'home');
  const wait = w.service.addWait(bot.id, { when: '10m', prompt: 'Check' });
  w.store.db.prepare('UPDATE waits SET due_at = ? WHERE id = ?').run(0, wait.id);
  const first = w.service.tick();
  const second = w.service.tick();
  await second;
  release({ action: 'started' });
  await first;
  assert.equal(sends, 2, 'the second tick did not send');
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('a tick that loses the store between its enabled check and sync stops quietly', async () => {
  let calls = 0;
  const w = world({
    enabled: () => {
      calls += 1;
      return calls <= 1;
    },
  });
  await w.service.tick();
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('the page reports a damaged store without an error message, and the timer can stop', () => {
  const w = world({ openFail: Object.assign(new Error(), { name: 'StoreNewerError' }) });
  assert.deepEqual(w.service.state(), {
    ok: false,
    error: { code: 'newer', message: 'These bots were made by a newer MoPilot. Update MoPilot to open them.' },
  });
  w.service.clearError();
  const stop = w.service.start();
  stop();
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('an empty MEMORY.md reads as zero lines and an item with events fills Activity', () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  fs.writeFileSync(path.join(w.root, bot.slug, 'MEMORY.md'), '');
  const item = w.service.addItem(bot.id, { title: 'One' });
  w.service.updateItem(bot.id, item.number, { comment: 'A note' });
  const state: any = w.service.state();
  assert.equal((w.service.state() as any).bots.length, 1);
  assert.equal(state.bots[0].memoryLines, 0);
  assert.deepEqual(state.bots[0].memoryFacts, []);
  assert.equal(state.bots[0].activity.length, 2);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('a store that throws null still has a message, and list() covers both error names', () => {
  const nullish = createMolly({
    enabled: () => true,
    openStore: () => {
      throw null;
    },
    dir: '/tmp',
    root: '/tmp',
    chats: { records: new Map(), get: () => null, record: () => null, patchMeta: () => true, isDeleted: () => false },
    chatStarter: {},
    controller: {},
    send: async () => ({}),
    prefs: () => ({}),
    broadcast: () => undefined,
    fsOps: fs,
  });
  assert.deepEqual(nullish.state(), { ok: false, error: { code: 'failed', message: 'The bots database could not be opened.' } });
  assert.throws(() => nullish.list());
});

test('a missing MEMORY.md and SOUL.md read as empty and forget refuses a blank fact', () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  fs.rmSync(path.join(w.root, bot.slug, 'MEMORY.md'));
  fs.rmSync(path.join(w.root, bot.slug, 'SOUL.md'));
  const state: any = w.service.state();
  assert.equal(state.bots[0].memoryLines, 0);
  assert.equal(state.bots[0].soul, '');
  assert.throws(() => w.service.forgetMemory(bot.id, null as any), /No memory line/);
  assert.throws(() => w.service.updateSoul(bot.id, null as any), /needs words/);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('a damaged or newer store answers twice and names both codes', () => {
  for (const name of ['StoreDamagedError', 'StoreNewerError']) {
    const w = world({ openFail: Object.assign(new Error(name), { name }) });
    assert.equal(w.service.state().ok, false);
    assert.equal(w.service.state().ok, false);
    assert.throws(
      () => w.service.list(),
      (e: any) => e.code === (name === 'StoreNewerError' ? 'newer' : 'damaged'),
    );
    fs.rmSync(w.root, { recursive: true, force: true });
  }
});

test('a store that cannot be opened says the cause a person can act on, and never says a copy was kept', () => {
  const said = (extra: object) => {
    const w = world({ openFail: Object.assign(new Error('/secret/path'), extra) });
    const { error } = w.service.state() as any;
    fs.rmSync(w.root, { recursive: true, force: true });
    assert.equal(error.code, 'failed');
    return error.message;
  };
  assert.equal(said({ errcode: 5 }), 'Another program is using the bots database.');
  assert.equal(said({ errcode: 13 }), 'The disk is full.');
  assert.equal(said({ code: 'ENOSPC' }), 'The disk is full.');
  assert.equal(said({ errcode: 14 }), 'MoPilot is not allowed to open or change the bots database.');
  assert.equal(said({ code: 'EACCES' }), 'MoPilot is not allowed to open or change the bots database.');
});
