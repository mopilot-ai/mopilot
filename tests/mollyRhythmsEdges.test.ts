// The edges of a bot's rhythms: the service's defaults (no pull-request reader, no unattended marker, no id source), every check doing nothing while off or without a store, missing words and files, suggestions in each state, appending to memory files, and a handed chat whose record has no time.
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
const { applyTidy } = await import('../shared/molly/tidy.mjs');

function world(o: { enabled?: () => boolean; openStore?: () => any; defaults?: boolean } = {}) {
  let seq = 0;
  let clock = new Date(2026, 11, 2, 10).getTime();
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const store = createStore({ db, now: () => clock, newId: () => `id-${++seq}` });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'molly-edges-'));
  const records = new Map<string, any>();
  const sent: any[] = [];
  const chats = {
    records,
    isDeleted: () => false,
    get: (id: string) => records.get(id) ?? null,
    record: (id: string) => records.get(id) ?? null,
    patchMeta(id: string, patch: any) {
      const rec = records.get(id) ?? { segments: [{ kind: 'codex' }], updatedAt: clock, meta: {} };
      records.set(id, { ...rec, meta: { ...rec.meta, ...patch } });
      return true;
    },
  };
  const service = createMolly({
    enabled: o.enabled ?? (() => true),
    openStore: o.openStore ?? (() => store),
    dir: root,
    root,
    chats,
    chatStarter: {
      startCodex(_c: string, _w: any, options: any) {
        const id = `chat-${++seq}`;
        chats.patchMeta(id, options.meta);
        return id;
      },
    },
    controller: { state: { get: () => ({ turn: 'idle' }) } },
    send: async (chatId: string, item: any) => (sent.push({ chatId, text: JSON.stringify(item) }), { action: 'started' }),
    prefs: () => ({ defaultHarness: 'codex', permission: 'default' }),
    broadcast: () => {},
    fsOps: fs,
    now: () => clock,
    // the service's own defaults: no reader, no marker, ids from node:crypto
    ...(o.defaults ? {} : { newId: () => `id-${++seq}` }),
  });
  return {
    service,
    store,
    records,
    sent,
    root,
    tick: (ms: number) => (clock += ms),
    done: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

test('without a reader a pull-request wait counts the read as failed; without an id source ids are random', async () => {
  const w = world({ defaults: true });
  const bot = w.service.createBot({ name: 'Molly' });
  assert.match(bot.id, /^[0-9a-f-]{36}$/);
  const { chatId } = await w.service.openChat(bot.id, 'home');
  const wait = w.service.watchPr(bot.id, chatId, { url: 'https://github.com/a/b/pull/1' });
  assert.match(wait.id, /^[0-9a-f-]{36}$/);
  await w.service.checkPrs();
  assert.equal(w.store.waits.get(wait.id).spec.failures, 1);
  // a run's chat with no marker still starts
  const run = await w.service.runNow(bot.id, 'look');
  assert.equal(run.status, 'running');
  assert.throws(() => w.service.watchPr(bot.id, chatId, {}), /full GitHub URL/);
  assert.throws(() => w.service.watchPr(bot.id, chatId), /full GitHub URL/);
  assert.throws(() => w.service.schedule(bot.id, chatId, { every: 'every 2h' }), /what to do/);
  w.done();
});

test('every check does nothing while bots are off or the store cannot open', async () => {
  let on = true;
  const off = world({ enabled: () => on });
  const bot = off.service.createBot({ name: 'Molly' });
  off.records.set('plain', { segments: [{ kind: 'codex' }], updatedAt: 1, meta: {} });
  await off.service.handChat(bot.id, 'plain');
  on = false;
  await off.service.checkPrs();
  await off.service.tickRuns();
  await off.service.checkHanded();
  off.done();
  const broken = world({
    openStore: () => {
      throw Object.assign(new Error('bad'), { name: 'StoreDamagedError' });
    },
  });
  await broken.service.checkPrs();
  await broken.service.tickRuns();
  await broken.service.checkHanded();
  assert.equal(broken.sent.length, 0);
  broken.done();
});

test('a look lists suggestions in each state, and a tidy-up appends to memory files with or without a last line break', async () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  w.service.suggest(bot.id, 'Open one');
  const dismissed = w.service.suggest(bot.id, 'Dismissed one');
  w.service.dismissSuggestion(bot.id, dismissed.id);
  const started = w.service.suggest(bot.id, 'Started one');
  await w.service.startSuggestion(bot.id, started.id);
  const both = w.service.suggest(bot.id, 'Started then dismissed');
  await w.service.startSuggestion(bot.id, both.id);
  w.service.dismissSuggestion(bot.id, both.id);
  await w.service.runNow(bot.id, 'look');
  const text = JSON.parse(w.sent.at(-1).text);
  const said = JSON.stringify(text);
  assert.match(said, /Still listed[^]*Open one/);
  assert.match(said, /started these recently[^]*Started one/);
  assert.match(said, /dismissed these[^]*Dismissed one/);

  const folder = path.join(w.root, bot.slug);
  fs.mkdirSync(path.join(folder, 'memory'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'memory', 'archive.md'), '- old line');
  fs.writeFileSync(path.join(folder, 'memory', 'notes.md'), '- kept\n');
  fs.writeFileSync(path.join(folder, 'MEMORY.md'), Array.from({ length: 10 }, (_, i) => `- 2026-12-01 fact ${i}`).join('\n'));
  w.tick(31 * 60_000);
  await w.service.tickRuns();
  const run = await w.service.runNow(bot.id, 'tidy');
  w.service.tidyMemory(bot.id, run.chatId, [
    { op: 'retire', line: 'L1', reason: 'stale' },
    { op: 'demote', lines: ['L2'], topic: 'notes' },
  ]);
  assert.equal(fs.readFileSync(path.join(folder, 'memory', 'archive.md'), 'utf8'), '- old line\n- 2026-12-01 fact 0 (retired: stale)\n');
  assert.equal(fs.readFileSync(path.join(folder, 'memory', 'notes.md'), 'utf8'), '- kept\n- 2026-12-01 fact 1\n');
  // undo after MEMORY.md was deleted: it changed since, so it is refused
  const entry = w.store.memory.list(bot.id).find((e: any) => e.action === 'tidy');
  fs.rmSync(path.join(folder, 'MEMORY.md'));
  assert.throws(() => w.service.undoMemory(bot.id, entry.id), /changed since/);
  // a demote with no topic names why
  assert.equal(applyTidy('- 2026-01-01 a', [{ op: 'demote', lines: ['L1'] }]).skipped[0].why, 'a topic is lowercase words joined by "-"');
  w.done();
});

test('a handed chat whose record has no time starts from nothing and is told on its first time', async () => {
  const w = world();
  const bot = w.service.createBot({ name: 'Molly' });
  w.records.set('plain', { segments: [{ kind: 'codex' }], meta: {} });
  const { wait } = await w.service.handChat(bot.id, 'plain');
  assert.equal(wait.spec.seenAt, 0);
  await w.service.checkHanded();
  const before = w.sent.length;
  w.records.get('plain').updatedAt = 5;
  await w.service.checkHanded();
  assert.equal(w.sent.length, before + 1);
  delete w.records.get('plain').updatedAt;
  await w.service.checkHanded();
  assert.equal(w.sent.length, before + 1, 'no time is no news');
  w.done();
});
