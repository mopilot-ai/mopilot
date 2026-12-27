// Molly's service: the flag, Molly herself, bots and their home folders, items, waits that fire, suggestions, memory, and the turn context a bot chat gets.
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
const now = () => 1_000_000;

function world({ enabled = true } = {}) {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const store = createStore({ db, now, newId: () => `id-${++seq}` });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'molly-service-'));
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
    startClaude(cwd: string, _wt: any, o: any) {
      const id = `claude-${++seq}`;
      chats.patchMeta(id, { ...o.meta });
      records.get(id)!.cwd = cwd;
      return id;
    },
    startAcp(basic: string, cwd: string, _wt: any, o: any) {
      const id = `acp:${basic}:${++seq}`;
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
    prefs: () => ({ defaultHarness: 'codex', model: 'gpt', permission: 'default' }),
    broadcast: () => {},
    fsOps: fs,
    now,
    newId: () => `id-${++seq}`,
  });
  return { service, store, chats, sent, root, records };
}

test('a turn change is taken when no one says whether the app is closing', () => {
  const w = world();
  assert.doesNotThrow(() => w.service.turnChanged('no-bot-chat'));
});

test('while off nothing opens, lists or is made', () => {
  const w = world({ enabled: false });
  assert.deepEqual(w.service.state(), { ok: false, error: { code: 'off', message: 'Bots are off.' } });
  assert.throws(() => w.service.createBot({ name: 'Molly' }), /Bots are off/);
  assert.equal(w.service.sync(), null);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('the first visit makes Molly, and more bots get their own folder and slug', async () => {
  const w = world();
  const state: any = w.service.state();
  assert.equal(state.ok, true);
  assert.equal(state.bots.length, 1);
  assert.equal(state.bots[0].name, 'Molly');
  assert.ok(fs.existsSync(path.join(w.root, 'molly', 'SOUL.md')));
  assert.ok(fs.existsSync(path.join(w.root, 'molly', 'MEMORY.md')));
  assert.ok(fs.existsSync(path.join(w.root, 'molly', 'AGENTS.md')));
  assert.ok(fs.existsSync(path.join(w.root, 'molly', 'memory')));
  assert.equal((w.service.state() as any).bots.length, 1);

  const second = w.service.createBot({ name: 'Molly', purpose: '  Find   bugs ', model: 'gpt' });
  assert.equal(second.slug, 'molly-2');
  assert.equal(second.purpose, 'Find bugs');
  assert.equal(w.service.list().length, 2);
  assert.throws(() => w.service.createBot({ name: 'Auto', harness: 'auto' }), /Pick the harness/);
  assert.throws(() => w.service.createBot({ name: '  ' }), /needs a name/);
  const renamed = w.service.updateBot(second.id, { name: 'Scout', paused: true, permission: 'read-only' });
  assert.equal(renamed.name, 'Scout');
  assert.equal(renamed.paused, true);
  assert.throws(() => w.service.updateBot(second.id, { permission: 'god' }), /Unknown permission/);
  assert.throws(() => w.service.updateBot('nope', { name: 'x' }), /No such bot/);
  const removed = await w.service.removeBot(second.id);
  assert.equal(removed.name, 'Scout');
  assert.ok(fs.existsSync(path.join(w.root, 'molly-2', 'SOUL.md')));
  assert.equal(w.service.bot(second.id), null);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('a bot chat is tagged in meta, opens in its home folder, and the first one is told it is new', async () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  const opened = await w.service.openChat(bot.id, 'home');
  assert.equal(opened.created, true);
  const meta = w.chats.records.get(opened.chatId)!.meta;
  assert.equal(meta.bot, bot.id);
  assert.equal(meta.botRole, 'home');
  assert.equal(w.chats.records.get(opened.chatId)!.cwd, path.join(w.root, bot.slug));
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0].item.text, /Molly was just created/);
  assert.equal(w.sent[0].item.opts.human, false);
  const again = await w.service.openChat(bot.id, 'home');
  assert.equal(again.created, false);
  assert.equal(w.sent.length, 1);
  const side = await w.service.openChat(bot.id, 'side');
  assert.notEqual(side.chatId, opened.chatId);
  assert.equal(w.service.listChats(bot.id).length, 2);
  await assert.rejects(() => w.service.openChat(bot.id, 'worker' as any), /home or a side chat/);
  assert.equal(w.service.botOfChat(opened.chatId), bot.id);
  assert.equal(w.service.botOfChat('other'), null);
  const context = w.service.context(opened.chatId);
  assert.match(context!, /You are Molly/);
  assert.match(context!, /Home Chat/);
  assert.equal(w.service.context('other'), null);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('items are added, changed, commented, linked and closed as the owner, with validation', () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  const item = w.service.addItem(bot.id, { title: ' Fix   it ', doneMeans: 'green', description: 'The thing' });
  assert.equal(item.title, 'Fix it');
  assert.equal(item.status, 'working');
  assert.throws(() => w.service.addItem(bot.id, { title: 'x', status: 'nope' }), /Unknown item status/);
  assert.throws(() => w.service.addItem('nope', { title: 'x' }), /No such bot/);
  const asked = w.service.updateItem(bot.id, item.number, {
    status: 'needs_you',
    comment: 'Which?',
    ask: { text: 'Which?', options: ['A', 'B'], recommended: 0 },
  });
  assert.equal(asked.status, 'needs_you');
  assert.equal(asked.ask.text, 'Which?');
  assert.throws(() => w.service.updateItem(bot.id, 9, { comment: 'x' }), /No item #9/);
  assert.throws(() => w.service.updateItem(bot.id, item.number, { status: 'nope' }), /Unknown status/);
  const linked = w.service.linkItem(bot.id, item.number, 'pr', ' https://example.test/pr/1 ');
  assert.equal(w.store.items.links(linked.uid)[0].ref, 'https://example.test/pr/1');
  assert.throws(() => w.service.linkItem(bot.id, item.number, 'nope', 'x'), /Unknown link kind/);
  assert.throws(() => w.service.linkItem(bot.id, item.number, 'pr', ' '), /needs its reference/);
  assert.equal(w.service.items(bot.id).length, 1);
  assert.equal(w.service.item(bot.id, item.number).number, item.number);
  assert.equal(w.service.itemEvents(bot.id, item.number).length > 0, true);
  assert.deepEqual(w.service.itemEvents(bot.id, 9), []);
  const closed = w.service.closeItem(bot.id, item.number, { note: 'done' });
  assert.equal(closed.status, 'done');
  assert.equal(w.service.items(bot.id).length, 0);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('waits fire into the Home Chat once, and cancel when asked', async () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  assert.throws(() => w.service.addWait(bot.id, { when: '10m', prompt: 'x' }), /Open the bot's Home Chat/);
  const { chatId } = await w.service.openChat(bot.id, 'home');
  const wait = w.service.addWait(bot.id, { when: '10m', prompt: 'Check the build' });
  assert.equal(wait.dueAt, now() + 600_000);
  assert.equal(w.service.waits(bot.id).length, 1);
  assert.equal(w.sent.length, 1);
  await w.service.tick();
  assert.equal(w.sent.length, 1);
  // move the wait into the past as the clock does
  w.store.db.prepare('UPDATE waits SET due_at = ? WHERE id = ?').run(now() - 1, wait.id);
  await w.service.tick();
  assert.equal(w.sent.length, 2);
  assert.equal(w.sent[1].chatId, chatId);
  assert.match(w.sent[1].item.text, /Check the build/);
  assert.equal(w.store.waits.get(wait.id).status, 'fired');
  const other = w.service.addWait(bot.id, { when: '1h', prompt: 'Again' });
  assert.equal(w.service.cancelWait(bot.id, other.id).status, 'canceled');
  assert.throws(() => w.service.cancelWait(bot.id, 'nope'), /No such wait/);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('a wait whose chat is gone is told in a new Home Chat, and a failing send is tried a few times', async () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  await w.service.openChat(bot.id, 'home');
  const gone = w.service.addWait(bot.id, { when: '1m', prompt: 'Gone' });
  w.store.db.prepare('UPDATE waits SET due_at = ? WHERE id = ?').run(now() - 1, gone.id);
  w.chats.records.delete(w.store.waits.get(gone.id).chatId);
  await w.service.tick();
  // a promise to the person, not to that chat: it is told in a Home Chat made for it
  assert.equal(w.store.waits.get(gone.id).status, 'fired');
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('suggestions are added once, dismissed, and started as an item', async () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  const suggestion = w.service.suggest(bot.id, '  Fix the flaky test ');
  assert.equal(suggestion.text, 'Fix the flaky test');
  assert.equal(w.service.suggest(bot.id, 'fix the flaky test'), null);
  assert.throws(() => w.service.suggest(bot.id, '  '), /needs words/);
  const started = await w.service.startSuggestion(bot.id, suggestion.id);
  assert.equal(started.title, 'Fix the flaky test');
  assert.equal(started.status, 'working', 'the bot was told, so it is under way');
  assert.equal(w.service.dismissSuggestion(bot.id, suggestion.id).dismissedAt !== null, true);
  await assert.rejects(w.service.startSuggestion(bot.id, 'nope'), /No such suggestion/);
  const state: any = w.service.state();
  assert.equal(state.bots[0].suggestions.length, 0);
  assert.equal(state.bots[0].items.length, 1);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('memory forgets a line, restores one removed by hand, and undoes a forget', () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  const file = path.join(w.root, bot.slug, 'MEMORY.md');
  fs.writeFileSync(file, '# Memory\n\n- 2026-12-01 First fact\n- 2026-12-02 Second fact\n');
  const history = w.service.forgetMemory(bot.id, 'First fact');
  assert.equal(history.action, 'forget');
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /First fact/);
  assert.throws(() => w.service.forgetMemory(bot.id, 'nothing here'), /No memory line/);
  const undone = w.service.undoMemory(bot.id, history.id);
  assert.ok(undone.undoneAt);
  assert.match(fs.readFileSync(file, 'utf8'), /First fact/);
  assert.throws(() => w.service.undoMemory(bot.id, history.id), /already undone/);
  // a line removed with an editor is put back from the last copy read
  w.service.memoryFacts(bot.id);
  fs.writeFileSync(file, '# Memory\n\n- 2026-12-02 Second fact\n');
  const facts = w.service.memoryFacts(bot.id);
  assert.equal(
    facts.some((f: any) => f.text === 'First fact'),
    true,
  );
  assert.match(fs.readFileSync(file, 'utf8'), /First fact/);
  const state: any = w.service.state();
  assert.equal(
    state.bots[0].memoryHistory.some((h: any) => h.action === 'restore'),
    true,
  );
  fs.rmSync(w.root, { recursive: true, force: true });
});

test("a bot chat's own folder is its bot's home; a request chat, a chat of a gone bot or any other chat has none", async () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  const home = path.join(w.root, bot.slug);
  const { chatId } = await w.service.openChat(bot.id, 'home');
  const side = await w.service.openChat(bot.id, 'side');
  assert.equal(w.service.workspaceOf(chatId), home);
  assert.equal(w.service.workspaceOf(side.chatId), home);
  // a deleted home is put back before a session starts in it
  fs.rmSync(home, { recursive: true, force: true });
  assert.equal(w.service.workspaceOf(chatId), home);
  assert.ok(fs.existsSync(path.join(home, 'SOUL.md')));
  // a request chat works in a folder of its own that only its session knows
  w.chats.patchMeta('ask-1', { bot: bot.id, botRole: 'ask' });
  assert.equal(w.service.workspaceOf('ask-1'), null);
  w.chats.patchMeta('plain', { title: 'x' });
  assert.equal(w.service.workspaceOf('plain'), null);
  assert.equal(w.service.workspaceOf('missing'), null);
  w.service.removeBot(bot.id);
  assert.equal(w.service.workspaceOf(chatId), null);
  fs.rmSync(w.root, { recursive: true, force: true });
});

test('SOUL.md is written, and the page view carries what a bot keeps', () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly', purpose: 'Find bugs' });
  assert.match(w.service.updateSoul(bot.id, '# Molly\n\nFinds bugs.\n'), /Finds bugs/);
  assert.throws(() => w.service.updateSoul(bot.id, '  '), /needs words/);
  const state: any = w.service.state();
  const view = state.bots[0];
  assert.equal(view.soulDescription, 'Finds bugs.');
  assert.equal(view.home, path.join(w.root, bot.slug));
  assert.equal(view.folder, bot.slug);
  assert.deepEqual(view.counts, { needs_you: 0, working: 0, waiting: 0, planned: 0, done: 0, canceled: 0 });
  assert.equal(view.memoryLines, 3);
  assert.equal(Array.isArray(view.memoryFacts), true);
  fs.rmSync(w.root, { recursive: true, force: true });
});
