// Molly's service at its edges: a damaged or newer store, the flag turning off, a first bot that cannot be made, bad item states, a failing wait and its retries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { refusedSend } from './support/refusedSend.ts';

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
  sendFails = false,
}: {
  enabled?: () => boolean;
  openFail?: any;
  prefs?: any;
  sendFails?: boolean;
} = {}) {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const store = createStore({ db, now: () => 1_700_000_000_000, newId: () => `id-${++seq}` });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'molly-edges-'));
  const records = new Map<string, any>();
  const sent: any[] = [];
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
  const errors: any[] = [];
  let open = openFail;
  const service = createMolly({
    enabled,
    openStore: () => {
      if (open) throw open;
      return store;
    },
    dir: root,
    root,
    chats,
    chatStarter: {
      startCodex: (cwd: string, _wt: any, o: any) => (
        chats.patchMeta(`c-${++seq}`, { ...o.meta }), (records.get(`c-${seq}`)!.cwd = cwd), `c-${seq}`
      ),
    },
    controller: { state: { get: () => ({ turn: 'idle', queue: [] }) } },
    send: async (chatId: string, item: any) => {
      if (sendFails) return refusedSend(item, 'send failed');
      sent.push({ chatId, item });
      return { action: 'started' };
    },
    prefs: () => prefs ?? { defaultHarness: 'codex', model: null, permission: 'default' },
    broadcast: () => {},
    onError: (e: any) => errors.push(e),
    fsOps: fs,
    now: () => 1_700_000_000_000,
    newId: () => `id-${++seq}`,
  });
  return { service, store, root, records, sent, errors, chats, setOpen: (e: any) => (open = e) };
}

test('a damaged or newer store is reported, and the page can start fresh', () => {
  const damaged: any = Object.assign(new Error('the database could not be read'), { name: 'StoreDamagedError' });
  const newer: any = Object.assign(new Error('from a newer app'), { name: 'StoreNewerError' });
  const w = world({ openFail: damaged });
  assert.deepEqual(w.service.state(), { ok: false, error: { code: 'damaged', message: 'Your bots could not be read. A copy was kept.' } });
  assert.equal(w.errors.length, 1);
  w.service.clearError();
  w.setOpen(newer);
  assert.equal(w.service.state().error.code, 'newer');
  w.setOpen(null);
  w.service.clearError();
  assert.equal(w.service.state().ok, true);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('turning the flag off closes the store, and off means nothing is listed', () => {
  let on = true;
  const w = world({ enabled: () => on });
  assert.equal(w.service.state().ok, true);
  const store = w.service.store;
  assert.ok(store);
  on = false;
  assert.equal(w.service.sync(), null);
  assert.equal(w.service.store, null);
  assert.equal(w.service.state().error.code, 'off');
  assert.equal(w.service.error, null);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('a first bot that cannot be made leaves an empty page instead of failing it', () => {
  const w = world({
    prefs: {
      get defaultHarness(): never {
        throw new Error('Pick the harness this bot runs on.');
      },
    },
  });
  const state: any = w.service.state();
  assert.equal(state.ok, true);
  assert.deepEqual(state.bots, []);
  assert.equal(w.errors.length, 1);
  assert.match(w.errors[0].message, /Pick the harness/);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('closed items stay closed, unknown bots and waits are refused, and a wait time must read', () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  const item = w.service.addItem(bot.id, { title: 'One' });
  w.service.closeItem(bot.id, item.number);
  assert.throws(() => w.service.closeItem(bot.id, item.number, { status: 'canceled' }), /stays closed/);
  assert.throws(() => w.service.updateItem(bot.id, item.number, { status: 'working' }), /not reopened/);
  assert.throws(() => w.service.addItem('nope', { title: 'x' }), /No such bot/);
  assert.throws(() => w.service.linkItem('nope', 1, 'pr', 'x'), /No such bot/);
  assert.throws(() => w.service.closeItem('nope', 1), /No such bot/);
  assert.throws(() => w.service.cancelWait(bot.id, 'nope'), /No such wait/);
  assert.equal(w.service.bot('nope'), null);
  assert.equal(w.service.item('nope', 1), null);
  assert.deepEqual(w.service.itemEvents('nope', 1), []);
  assert.equal(w.service.botOfChat('nope'), null);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('a failing wait is tried three times and then waits for the owner, never canceled', async () => {
  const w = world({ sendFails: true });
  const bot = w.service.createBot({ name: 'Molly' });
  const { chatId } = await w.service.openChat(bot.id, 'home');
  const wait = w.service.addWait(bot.id, { when: '10m', prompt: 'Check' });
  w.store.db.prepare('UPDATE waits SET due_at = ? WHERE id = ?').run(0, wait.id);
  assert.equal(w.store.waits.get(wait.id).chatId, chatId);
  await w.service.tick();
  assert.equal(w.store.waits.get(wait.id).attempts, 1);
  await w.service.tick();
  assert.equal(w.store.waits.get(wait.id).attempts, 2);
  await w.service.tick();
  const left = w.store.waits.get(wait.id);
  assert.equal(left.status, 'open');
  assert.equal(left.spec.undelivered.cause, 'The message could not be sent.');
  await w.service.tick();
  assert.equal(w.store.waits.get(wait.id).attempts, 3, 'it is not tried again until the owner says so');
  const stop = w.service.start();
  stop();
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('a wait must be in the future and a suggestion is never repeated', async () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  await w.service.openChat(bot.id, 'home');
  assert.throws(() => w.service.addWait(bot.id, { when: 'soon', prompt: 'x' }), /can't read/);
  assert.throws(() => w.service.addWait(bot.id, { when: '2020-01-01T00:00:00Z', prompt: 'x' }), /future/);
  const one = w.service.suggest(bot.id, 'Try this');
  assert.equal(w.service.suggest(bot.id, 'try this'), null);
  w.service.dismissSuggestion(bot.id, one.id);
  assert.equal(w.service.suggest(bot.id, 'Try this'), null);
  await assert.rejects(w.service.startSuggestion(bot.id, 'nope'), /No such suggestion/);
  assert.throws(() => w.service.undoMemory(bot.id, 999), /cannot be undone/);
  assert.throws(() => w.service.updateSoul(bot.id, ''), /needs words/);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('the page counts a long memory and keeps a closed item for the record', () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  const item = w.service.addItem(bot.id, { title: 'One' });
  w.service.closeItem(bot.id, item.number, { status: 'done', note: 'done' });
  fs.writeFileSync(path.join(w.root, bot.slug, 'MEMORY.md'), Array.from({ length: 205 }, (_, i) => `- fact ${i}`).join('\n'));
  const state: any = w.service.state();
  assert.equal(state.bots[0].memoryOmitted > 0, true);
  assert.equal(state.bots[0].closed.length, 1);
  assert.equal(state.bots[0].items.length, 0);
  fs.rmSync(w.root, { recursive: true, force: true });
});
