// A bot's tools: listed only in its own chats, acting as that chat's bot; items, memory, SOUL.md, suggestions and waits through the one registry every harness uses.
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
const { registerMollyTools } = require('../electron/molly/tools.cjs');
const { Registry } = require('../electron/capabilities/contract/registry.cjs');

let seq = 0;
const now = () => 2_000_000;

function world({ enabled = true } = {}) {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const store = createStore({ db, now, newId: () => `id-${++seq}` });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'molly-tools-'));
  const records = new Map();
  const sent: any[] = [];
  const chats = {
    records,
    isDeleted: () => false,
    get: (id: string) => records.get(id) ?? null,
    record: (id: string) => records.get(id) ?? null,
    patchMeta(id: string, patch: any) {
      const rec = records.get(id) ?? { segments: [{ kind: 'codex', nativeId: id }], updatedAt: now(), meta: {} };
      records.set(id, { ...rec, meta: { ...rec.meta, ...patch }, updatedAt: now() });
      return true;
    },
  };
  const starter = {
    startCodex(cwd: string, _wt: any, o: any) {
      const id = `codex-${++seq}`;
      chats.patchMeta(id, { ...o.meta });
      records.get(id)!.cwd = cwd;
      return id;
    },
  };
  const service = createMolly({
    enabled: () => enabled,
    openStore: () => store,
    dir: root,
    root,
    chats,
    chatStarter: starter,
    controller: { state: { get: () => ({ turn: 'idle', queue: [] }) } },
    send: async (chatId: string, item: any) => (sent.push({ chatId, item }), { action: 'started', id: item.id }),
    prefs: () => ({ defaultHarness: 'codex', model: null, permission: 'default' }),
    broadcast: () => {},
    fsOps: fs,
    now,
    newId: () => `id-${++seq}`,
  });
  const registry = new Registry();
  const dispose = registerMollyTools(registry, { service, owner: (ctx: any) => ctx.chatId });
  return { store, service, root, records, registry, dispose, sent };
}

const text = (res: any) => res.content.map((c: any) => c.text ?? '').join('');
const json = (res: any) => JSON.parse(text(res));
const jsonList = (res: any) => res.content.map((c: any) => JSON.parse(c.text));

test('the tools are listed only in a bot chat', async () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  const { chatId } = await w.service.openChat(bot.id, 'home');
  const names = w.registry.list({ chatId }).map((t: any) => t.name);
  assert.ok(names.includes('bot_item_list'));
  assert.ok(names.includes('bot_soul_update'));
  assert.equal(
    w.registry.list({ chatId: 'other' }).some((t: any) => t.name.startsWith('bot_')),
    false,
  );
  const refused = await w.registry.invoke('other', 's', 'bot_item_list', {});
  assert.equal(refused.ok, false);
  w.dispose();
  assert.equal(
    w.registry.list({ chatId }).some((t: any) => t.name.startsWith('bot_')),
    false,
  );
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('items go through the tools: add, list, show, update, comment, link and close', async () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  const { chatId } = await w.service.openChat(bot.id, 'home');
  const call = (tool: string, args: object = {}) => w.registry.invoke(chatId, 's', tool, args);
  const added = json(await call('bot_item_add', { title: 'Fix it', done_means: 'green', description: 'The thing' }));
  assert.equal(added.number, 1);
  assert.equal(added.status, 'planned', 'nobody works on it yet');
  const list = jsonList(await call('bot_item_list'));
  assert.equal(list.length, 1);
  assert.equal(list[0].done_means, 'green');
  const shown = json(await call('bot_item_show', { number: 1 }));
  assert.equal(shown.events.length, 1);
  const changed = json(
    await call('bot_item_update', {
      number: 1,
      status: 'needs_you',
      comment: 'Which?',
      ask: 'Which one?',
      options: ['A', 'B'],
      recommended: 1,
      expected_version: shown.version,
    }),
  );
  assert.equal(changed.status, 'needs_you');
  assert.equal(changed.ask.text, 'Which one?');
  assert.equal((await call('bot_item_update', { number: 1, comment: 'stale', expected_version: 1 })).error.code, 'stale');
  const commented = json(await call('bot_item_comment', { number: 1, text: 'A note' }));
  assert.equal(commented.version > changed.version, true);
  const linked = json(await call('bot_item_link', { number: 1, kind: 'pr', ref: 'https://github.com/o/r/pull/1' }));
  assert.equal(linked.number, 1);
  assert.equal(w.store.items.links(linked.uid)[0].kind, 'pr');
  const closed = json(await call('bot_item_close', { number: 1, note: 'done' }));
  assert.equal(closed.status, 'done');
  const canceled = json(await call('bot_item_add', { title: 'Drop it', status: 'working' }));
  assert.equal(canceled.status, 'working', 'one the bot starts on itself says so');
  assert.equal(json(await call('bot_item_close', { number: canceled.number, canceled: true })).status, 'canceled');
  assert.equal((await call('bot_item_show', { number: 9 })).error.code, 'not_found');
  assert.equal((await call('bot_item_list', { include_closed: true })).ok, true);
  assert.equal(jsonList(await call('bot_item_list', { status: 'done' })).length, 1);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('memory, SOUL.md, suggestions, waits and the bot list work through the tools', async () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  const { chatId } = await w.service.openChat(bot.id, 'home');
  const call = (tool: string, args: object = {}) => w.registry.invoke(chatId, 's', tool, args);
  fs.writeFileSync(path.join(w.root, bot.slug, 'MEMORY.md'), '# Memory\n\n- 2026-12-01 Likes tests\n');
  const forgotten = json(await call('bot_memory_forget', { fact: 'Likes tests' }));
  assert.equal(forgotten.action, 'forget');
  assert.doesNotMatch(fs.readFileSync(path.join(w.root, bot.slug, 'MEMORY.md'), 'utf8'), /Likes tests/);
  assert.equal((await call('bot_memory_forget', { fact: 'nothing' })).error.code, 'not_found');
  assert.equal(json(await call('bot_soul_update', { text: '# Molly\n\nFinds bugs.' })).saved.includes('Finds bugs'), true);
  const suggestion = json(await call('bot_suggest', { text: 'Try the flaky test' }));
  assert.equal(suggestion.text, 'Try the flaky test');
  assert.equal((await call('bot_suggest', { text: '  ' })).error.code, 'bad_suggestion');
  const wait = json(await call('bot_wait_create', { when: '10m', prompt: 'Check' }));
  assert.equal(wait.kind, 'time');
  assert.equal(jsonList(await call('bot_wait_list')).length, 1);
  assert.equal(json(await call('bot_wait_cancel', { id: wait.id })).status, 'canceled');
  assert.equal((await call('bot_wait_create', { when: 'later', prompt: 'x' })).error.message.includes("can't read"), true);
  const bots = jsonList(await call('bot_list'));
  assert.deepEqual(
    bots.map((b: any) => b.name),
    ['Molly'],
  );
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('while the flag is off the tools are not listed and refuse calls', async () => {
  const w = world({ enabled: false });
  const names = w.registry.list({ chatId: 'any' }).map((t: any) => t.name);
  assert.equal(
    names.some((n: string) => n.startsWith('bot_')),
    false,
  );
  const res = await w.registry.invoke('any', 's', 'bot_item_list', {});
  assert.equal(res.ok, false);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('an empty list, a repeated suggestion and no wait answer with no content', async () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  const { chatId } = await w.service.openChat(bot.id, 'home');
  const call = (tool: string, args: object = {}) => w.registry.invoke(chatId, 's', tool, args);
  assert.deepEqual(jsonList(await call('bot_item_list')), []);
  assert.deepEqual(jsonList(await call('bot_wait_list')), []);
  assert.equal(json(await call('bot_suggest', { text: 'One thing' })).text, 'One thing');
  const repeated = await call('bot_suggest', { text: 'One thing' });
  assert.equal(repeated.ok, true);
  assert.deepEqual(repeated.content, []);
  const item = json(await call('bot_item_add', { title: 'One' }));
  const working = json(await call('bot_item_update', { number: item.number, status: 'waiting', note: 'CI' }));
  assert.equal(working.status, 'waiting');
  fs.rmSync(w.root, { recursive: true, force: true });
});
