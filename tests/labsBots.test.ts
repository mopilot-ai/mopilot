// Settings > Labs and Bots as a Labs feature: who wins when a switch is resolved, which keys main accepts, the file the choice lives in, and Bots turning off while a pass is running.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LABS, LABS_KEYS, cleanChoices, isLabsKey, labsRows } from '../shared/labs.mjs';

const require = createRequire(import.meta.url);
const { Flags } = require('../electron/platform/flags.cjs');
const { createLabsChoices } = require('../electron/platform/labsChoices.cjs');
const { registerLabs } = require('../electron/app/labs.cjs');
const { DatabaseSync } = require('node:sqlite');
const { createStore } = require('../electron/molly/store/index.cjs');
const { migrate } = require('../electron/molly/store/migrations.cjs');
const { createMolly } = require('../electron/molly/service.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'labs-'));
const defs = (d = false) => [
  { key: 'molly', default: d, owner: 'x', mode: 'toggle', description: 'x', remove: '2099-01-01' },
  { key: 'molly.asks', default: false, owner: 'x', mode: 'toggle', description: 'x', remove: '2099-01-01' },
  { key: 'other', default: false, owner: 'x', mode: 'toggle', description: 'x', remove: '2099-01-01' },
  { key: 'harness.claude.enabled', default: true, owner: 'x', mode: 'kill', description: 'x', remove: 'permanent' },
];
const flags = (choices: Record<string, boolean>, extra: any = {}) =>
  new Flags({
    file: path.join(tmp(), 'f.json'),
    url: null,
    channel: () => 's',
    version: '1',
    defs: defs(extra.shipped),
    choices: { get: () => choices },
    ...extra,
  });

test('the list is explicit: Bots alone; requests from outside wait for a real trial and stay off', () => {
  assert.deepEqual(LABS_KEYS, ['molly']);
  assert.equal(isLabsKey('molly.asks'), false);
  assert.equal(isLabsKey('molly.slack'), false);
  assert.deepEqual(
    labsRows({}).map((f) => f.key),
    ['molly'],
  );
  assert.equal(labsRows({ molly: true }).length, 1);
  // a row that needs another shows only while that one is on
  const rows = [
    { ...LABS[0], key: 'a' },
    { ...LABS[0], key: 'b', needs: 'a' },
  ];
  assert.deepEqual(
    labsRows({}, rows).map((f) => f.key),
    ['a'],
  );
  assert.deepEqual(
    labsRows({ a: true }, rows).map((f) => f.key),
    ['a', 'b'],
  );
  assert.ok(LABS.every((f) => f.line.length <= 72 && f.name.length <= 40));
  assert.equal(isLabsKey('other'), false);
  assert.equal(isLabsKey(7), false);
  assert.deepEqual(cleanChoices({ molly: true, other: true, 'molly.asks': 'yes' }), { molly: true });
  assert.deepEqual(cleanChoices([true]), {});
  assert.deepEqual(cleanChoices(null), {});
});

test('no choice means the build default; a choice turns a Labs feature on or off', () => {
  assert.equal(flags({}).isEnabled('molly'), false);
  assert.equal(flags({ molly: true }).isEnabled('molly'), true);
  assert.equal(flags({ molly: false }).isEnabled('molly'), false);
});

test('only Labs keys that are toggles the build ships off take a choice', () => {
  const f = flags({ other: true, 'harness.claude.enabled': false });
  assert.equal(f.isEnabled('other'), false);
  assert.equal(f.isEnabled('harness.claude.enabled'), true);
  // once the feature ships for everyone an old choice never pins it
  assert.equal(flags({ molly: false }, { shipped: true }).isEnabled('molly'), true);
});

test('a server kill wins over the choice, and a developer override keeps winning over both', () => {
  const dir = tmp();
  const file = path.join(dir, 'f.json');
  fs.writeFileSync(file, JSON.stringify({ fetchedAt: Date.now(), version: '1', channel: 's', schema: 2, flags: { molly: false } }));
  const killed = new Flags({
    file,
    url: 'https://x/api/flags',
    channel: () => 's',
    version: '1',
    defs: defs(),
    choices: { get: () => ({ molly: true }) },
    fetch: async () => ({ ok: false }),
  });
  assert.equal(killed.isEnabled('molly'), false);
  assert.equal(killed.lockedBy('molly'), 'server');
  assert.equal(killed.lockedBy('molly.asks'), null);
  const dev = flags({ molly: false }, { override: { molly: true } });
  assert.equal(dev.isEnabled('molly'), true);
  assert.equal(dev.lockedBy('molly'), 'developer');
  // a server that answers true for a toggle still yields to the person's off
  fs.writeFileSync(file, JSON.stringify({ fetchedAt: Date.now(), version: '1', channel: 's', schema: 2, flags: { molly: true } }));
  const on = new Flags({
    file,
    url: 'https://x/api/flags',
    channel: () => 's',
    version: '1',
    defs: defs(),
    choices: { get: () => ({ molly: false }) },
    fetch: async () => ({ ok: false }),
  });
  assert.equal(on.isEnabled('molly'), false);
});

test('the choices file keeps only Labs keys, survives garbage and refuses other keys', () => {
  const dir = tmp();
  const file = path.join(dir, 'labs.json');
  assert.deepEqual(createLabsChoices({ file }).get(), {});
  fs.writeFileSync(file, '{not json');
  assert.deepEqual(createLabsChoices({ file }).get(), {});
  fs.writeFileSync(file, JSON.stringify({ molly: true, shared: true }));
  const c = createLabsChoices({ file });
  assert.deepEqual(c.get(), { molly: true });
  assert.equal(c.set('shared.computerUse.enabled', true), false);
  assert.equal(c.set('molly', 'yes' as any), false);
  assert.equal(c.set('molly.slack', true), false);
  assert.equal(c.set('molly', false), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { molly: false });
  assert.deepEqual(createLabsChoices({ file }).get(), { molly: false });
});

test('labs:set refuses any other key, a locked one and a non-boolean; a valid switch publishes at once', async () => {
  const handlers: Record<string, any> = {};
  const ipcMain = { handle: (ch: string, fn: any) => (handlers[ch] = fn) };
  const choices = createLabsChoices({ file: path.join(tmp(), 'labs.json') });
  const changes: any[] = [];
  const f = new Flags({
    file: path.join(tmp(), 'f.json'),
    url: null,
    channel: () => 's',
    version: '1',
    defs: defs(),
    choices,
    onChange: (s: any) => changes.push(s),
  });
  registerLabs(ipcMain, { flags: f, choices });
  const rows = await handlers['labs:list']();
  assert.deepEqual(
    rows.map((r: any) => [r.key, r.on, r.choice, r.locked]),
    [['molly', false, null, null]],
  );
  assert.throws(() => handlers['labs:set']({}, 'other', true), /not a Labs feature/);
  assert.throws(() => handlers['labs:set']({}, 'molly', 'yes'), /not a Labs feature/);
  assert.throws(() => handlers['labs:set']({}, 'molly.asks', true), /not a Labs feature/);
  assert.deepEqual(choices.get(), {});
  const after = await handlers['labs:set']({}, 'molly', true);
  assert.equal(after[0].on, true);
  assert.equal(changes.at(-1).molly, true);
  assert.deepEqual(choices.get(), { molly: true });
  // switching it twice leaves one state
  await handlers['labs:set']({}, 'molly', true);
  assert.equal(changes.length, 1);
});

test('a developer override locks the row: labs:set refuses it', async () => {
  const handlers: Record<string, any> = {};
  const choices = createLabsChoices({ file: path.join(tmp(), 'labs.json') });
  const f = new Flags({
    file: path.join(tmp(), 'f.json'),
    url: null,
    channel: () => 's',
    version: '1',
    defs: defs(),
    choices,
    override: { molly: false },
  });
  registerLabs({ handle: (ch: string, fn: any) => (handlers[ch] = fn) }, { flags: f, choices });
  assert.equal((await handlers['labs:list']())[0].locked, 'developer');
  assert.throws(() => handlers['labs:set']({}, 'molly', true), /locked/);
  assert.deepEqual(choices.get(), {});
});

function world(onFlag: { on: boolean }) {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const store = createStore({ db, now: () => 1_000_000, newId: () => crypto.randomUUID() });
  let closed = 0;
  const realClose = store.close.bind(store);
  store.close = () => (closed++, realClose());
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'labs-molly-'));
  const records = new Map<string, any>();
  const chats = {
    records,
    isDeleted: () => false,
    get: (id: string) => records.get(id) ?? null,
    record: (id: string) => records.get(id) ?? null,
    patchMeta(id: string, patch: any) {
      const rec = records.get(id) ?? { segments: [{ kind: 'codex', nativeId: id }], updatedAt: 1, meta: {} };
      records.set(id, { ...rec, meta: { ...rec.meta, ...patch }, updatedAt: 1 });
      return true;
    },
  };
  let n = 0;
  const starter = { startCodex: (_c: string, _w: any, o: any) => (chats.patchMeta(`c${++n}`, { ...o.meta }), `c${n}`) };
  const gate: { release: () => void; wait: Promise<void> | null } = { release: () => {}, wait: null };
  const sent: any[] = [];
  const service = createMolly({
    enabled: () => onFlag.on,
    openStore: () => store,
    dir: root,
    root,
    chats,
    chatStarter: starter,
    controller: { state: { get: () => ({ turn: 'idle', queue: [] }) } },
    send: async (chatId: string, item: any) => {
      if (gate.wait) await gate.wait;
      sent.push({ chatId, item });
      return { action: 'started', id: item.id };
    },
    prefs: () => ({ defaultHarness: 'codex', permission: 'default' }),
    broadcast: () => {},
    fsOps: fs,
    now: () => 1_000_000,
  });
  return { service, store, gate, sent, root, closed: () => closed, db };
}

test('Bots turned off while a pass runs: the pass finishes, the store closes after it, nothing fires twice when Bots come back', async () => {
  const flag = { on: true };
  const w = world(flag);
  const bot = w.service.createBot({ name: 'Scout', harness: 'codex' });
  await w.service.openChat(bot.id, 'home');
  const wait = w.service.addWait(bot.id, { when: '1m', prompt: 'Check' });
  w.db.prepare('UPDATE waits SET due_at = ? WHERE id = ?').run(1, wait.id);
  let release!: () => void;
  w.gate.wait = new Promise<void>((r) => (release = r));
  const pass = w.service.internals.hold(() => w.service.tick());
  await new Promise((r) => setImmediate(r));
  // off while the send is in flight: new work sees "off" at once, the store stays open for the pass
  flag.on = false;
  assert.equal(w.service.sync(), null);
  assert.throws(() => w.service.createBot({ name: 'Late' }), /Bots are off/);
  assert.equal(w.closed(), 0);
  w.gate.wait = null;
  release();
  await pass;
  assert.equal(w.closed(), 1);
  assert.equal(w.sent.filter((s) => /Check/.test(s.item.text ?? '')).length, 1);
  // a second off, then on again: the wait stays fired, the bot is back
  assert.equal(w.service.sync(), null);
  assert.equal(w.closed(), 1);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('Bots switched on again before the pass ends keep the store open', async () => {
  const flag = { on: true };
  const w = world(flag);
  let release!: () => void;
  const blocked = new Promise<void>((r) => (release = r));
  const pass = w.service.internals.hold(() => blocked);
  flag.on = false;
  w.service.sync();
  flag.on = true;
  assert.ok(w.service.sync());
  release();
  await pass;
  assert.equal(w.closed(), 0);
  assert.ok(w.service.sync());
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('a kill older than the longest a switch is trusted locks nothing: lockedBy and isEnabled use one rule', () => {
  const dir = tmp();
  const file = path.join(dir, 'f.json');
  const old = Date.now() - 8 * 24 * 3600_000;
  fs.writeFileSync(file, JSON.stringify({ fetchedAt: old, version: '1', channel: 's', schema: 2, flags: { molly: false } }));
  const f = new Flags({
    file,
    url: 'https://x/api/flags',
    channel: () => 's',
    version: '1',
    defs: defs(),
    choices: { get: () => ({ molly: true }) },
    fetch: async () => ({ ok: false }),
    now: () => Date.now(),
  });
  assert.equal(f.isEnabled('molly'), true, 'a stale kill is not enforced');
  assert.equal(f.lockedBy('molly'), null, 'and does not lock the switch');
});
