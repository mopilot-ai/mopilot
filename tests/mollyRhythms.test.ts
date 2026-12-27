// Molly's background rhythms through the service, on a real store: a pull-request wait reads once for its baseline then wakes the bot on the first change or its deadline; schedules fire and move on; look around and tidy-up run in read-only, unattended chats of their own and end; a tidy-up applies checked operations with one Undo; a handed chat tells its bot each time it finishes a turn.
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
const { RUN_GRACE_MS, RUN_TIMEOUT_MS, PR_READ_FAILURES, UNATTENDED } = require('../electron/molly/rhythms.cjs');

const PR = 'https://github.com/acme/app/pull/12';

function world(o: { readPr?: (url: string, cwd: string) => Promise<any>; at?: number } = {}) {
  let seq = 0;
  let clock = o.at ?? new Date(2026, 11, 2, 10).getTime();
  const now = () => clock;
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const store = createStore({ db, now, newId: () => `id-${++seq}` });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'molly-rhythms-'));
  const records = new Map<string, any>();
  const working = new Set<string>();
  const sent: any[] = [];
  const marked: any[] = [];
  const opened: any[] = [];
  const errors: Error[] = [];
  let failSend = false;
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
    startCodex(_cwd: string, _wt: any, options: any) {
      const id = `codex-${++seq}`;
      opened.push(options);
      chats.patchMeta(id, { ...options.meta });
      return id;
    },
  };
  let readPr =
    o.readPr ??
    (async () => ({ state: 'OPEN', head: 'h1', pending: 1, checks: 1, checksPassed: false, mergeable: 'MERGEABLE', events: [] }));
  const service = createMolly({
    enabled: () => true,
    openStore: () => store,
    dir: root,
    root,
    chats,
    chatStarter: starter,
    controller: { state: { get: (id: string) => ({ turn: working.has(id) ? 'running' : 'idle', queue: [] }) } },
    send: async (chatId: string, item: any) => {
      if (failSend) return refusedSend(item, 'send failed');
      sent.push({ chatId, text: item.content?.[0]?.text ?? item.text ?? JSON.stringify(item) });
      return { action: 'started' };
    },
    prefs: () => ({ defaultHarness: 'codex', model: 'gpt', permission: 'default' }),
    broadcast: () => {},
    fsOps: fs,
    now,
    newId: () => `id-${++seq}`,
    readPr: (url: string, cwd: string) => readPr(url, cwd),
    markUnattended: (chatId: string, scheduled: any) => marked.push({ chatId, scheduled }),
    onError: (e: Error) => errors.push(e),
  });
  const bot = service.createBot({ name: 'Molly' });
  return {
    service,
    store,
    records,
    working,
    sent,
    marked,
    opened,
    errors,
    root,
    bot,
    tick: (ms: number) => (clock += ms),
    setRead: (fn: typeof readPr) => (readPr = fn),
    failSends: (v: boolean) => (failSend = v),
    texts: () => sent.map((x) => JSON.stringify(x)),
    done: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

test('a pull-request wait checks its URL and attempt, replaces an older one, and reads a baseline first', async () => {
  const w = world();
  const { chatId } = await w.service.openChat(w.bot.id, 'home');
  assert.throws(() => w.service.watchPr(w.bot.id, chatId, { url: 'acme/app#12' }), /full GitHub URL/);
  assert.throws(() => w.service.watchPr(w.bot.id, chatId, { url: PR, attempt: 3 }), /1 to 2/);
  assert.throws(() => w.service.watchPr(w.bot.id, chatId, { url: PR, forMinutes: 0 }), /1 minute to 7 days/);
  const first = w.service.watchPr(w.bot.id, chatId, { url: PR, worker: 'w1', itemNumber: 4, forMinutes: 30 });
  assert.equal(first.dueAt, w.store.waits.get(first.id).createdAt + 30 * 60_000);
  assert.deepEqual(first.spec, { attempt: 1, worker: 'w1', baseline: null, failures: 0 });
  const second = w.service.watchPr(w.bot.id, chatId, { url: PR, attempt: 2, worker: '', itemNumber: -1 });
  assert.equal(w.store.waits.get(first.id).outcome, 'replaced');
  assert.equal(second.itemNumber, null);
  assert.equal(second.spec.worker, null);
  await w.service.checkPrs();
  assert.equal(w.store.waits.get(second.id).spec.baseline.pending, 1, 'the first read is the baseline');
  const before = w.sent.length;
  await w.service.checkPrs();
  assert.equal(w.sent.length, before, 'nothing changed');
  w.setRead(async () => ({
    state: 'OPEN',
    head: 'h1',
    pending: 0,
    checks: 1,
    checksPassed: false,
    failed: 1,
    mergeable: 'MERGEABLE',
    events: [],
  }));
  await w.service.checkPrs();
  const wake = w.sent.at(-1);
  assert.equal(wake.chatId, chatId);
  assert.match(JSON.stringify(wake), /acme\/app#12.*fix attempt 2 of 2.*Its checks finished; 1 failed/);
  assert.equal(w.store.waits.get(second.id).status, 'fired');
  w.done();
});

test('a quiet pull request wakes the bot at its deadline; repeated read failures tell it and close the wait', async () => {
  const w = world({
    readPr: async () => ({ state: 'OPEN', head: 'h', pending: 0, checks: 1, checksPassed: true, mergeable: 'MERGEABLE', events: [] }),
  });
  const { chatId } = await w.service.openChat(w.bot.id, 'home');
  const wait = w.service.watchPr(w.bot.id, chatId, { url: PR, forMinutes: 10 });
  await w.service.checkPrs();
  w.tick(11 * 60_000);
  await w.service.checkPrs();
  assert.match(JSON.stringify(w.sent.at(-1)), /deadline passed with no change/);
  assert.equal(w.store.waits.get(wait.id).outcome, 'Its deadline passed with no change.');

  const again = w.service.watchPr(w.bot.id, chatId, { url: PR });
  w.setRead(async () => {
    throw new Error('gh: not signed in');
  });
  for (let i = 1; i < PR_READ_FAILURES; i++) {
    await w.service.checkPrs();
    assert.equal(w.store.waits.get(again.id).spec.failures, i);
  }
  await w.service.checkPrs();
  assert.match(JSON.stringify(w.sent.at(-1)), /could not be read 5 times in a row \(gh: not signed in\)/);
  assert.equal(w.store.waits.get(again.id).status, 'fired');

  // a read that works again clears the failures
  const third = w.service.watchPr(w.bot.id, chatId, { url: PR });
  w.store.waits.saveSpec(third.id, {
    ...w.store.waits.get(third.id).spec,
    baseline: { head: 'h', pending: 0, conflict: false, feedback: [] },
    failures: 2,
  });
  w.setRead(async () => ({ state: 'OPEN', head: 'h', pending: 0, checks: 1, checksPassed: true, mergeable: 'MERGEABLE', events: [] }));
  await w.service.checkPrs();
  assert.equal(w.store.waits.get(third.id).spec.failures, 0);
  w.done();
});

test("a paused bot's pull-request wait waits; one whose chat is gone or whose bot is gone is canceled", async () => {
  const w = world();
  const { chatId } = await w.service.openChat(w.bot.id, 'home');
  const wait = w.service.watchPr(w.bot.id, chatId, { url: PR });
  w.service.updateBot(w.bot.id, { paused: true });
  await w.service.checkPrs();
  assert.equal(w.store.waits.get(wait.id).spec.baseline, null);
  w.service.updateBot(w.bot.id, { paused: false });
  w.records.get(chatId).meta.archived = 1;
  await w.service.checkPrs();
  // its chat gone, the wait still stands: it is a promise to the person, delivered in the Home Chat
  assert.equal(w.store.waits.get(wait.id).status, 'open');
  w.service.cancelWait(w.bot.id, wait.id);
  // a wake that cannot be sent is not tried every minute: it waits for the owner under Needs you, with its cause and Try again
  delete w.records.get(chatId).meta.archived;
  const next = w.service.watchPr(w.bot.id, chatId, { url: PR });
  await w.service.checkPrs();
  w.setRead(async () => ({ state: 'MERGED', head: 'h1', pending: 0, checks: 1, mergeable: 'MERGEABLE', events: [] }));
  w.failSends(true);
  // the wake is tried three times, one at each look, before it waits for the owner
  await w.service.checkPrs();
  await w.service.checkPrs();
  assert.equal(w.store.waits.get(next.id).spec.undelivered, undefined);
  await w.service.checkPrs();
  assert.equal(w.store.waits.get(next.id).status, 'open');
  assert.match(w.errors.at(-1)!.message, /send failed/);
  assert.equal(w.store.waits.get(next.id).spec.undelivered.cause, 'The message could not be sent.');
  w.failSends(false);
  const before = w.sent.length;
  await w.service.checkPrs();
  assert.equal(w.sent.length, before, 'an undelivered wake waits for the owner');
  await w.service.retryWait(w.bot.id, next.id);
  await w.service.checkPrs();
  assert.match(JSON.stringify(w.sent.at(-1)), /It was merged/);
  w.done();
});

test('a schedule fires its prompt, moves to its next time, and is canceled like any wait', async () => {
  const w = world();
  const { chatId } = await w.service.openChat(w.bot.id, 'home');
  assert.throws(() => w.service.schedule(w.bot.id, chatId, { every: 'every 2h', prompt: ' ' }), /what to do/);
  assert.throws(() => w.service.schedule(w.bot.id, chatId, { every: 'every 1m', prompt: 'x' }), /15 minutes/);
  const wait = w.service.schedule(w.bot.id, chatId, { every: 'every 2h', prompt: 'Check the build' });
  assert.equal(wait.kind, 'repeat');
  assert.equal(wait.ref, 'every 2h');
  w.tick(2 * 3_600_000);
  await w.service.tick();
  assert.match(JSON.stringify(w.sent.at(-1)), /Check the build/);
  const moved = w.store.waits.get(wait.id);
  assert.equal(moved.status, 'open');
  assert.ok(moved.dueAt > wait.dueAt);
  w.service.cancelWait(w.bot.id, wait.id);
  assert.equal(w.store.waits.get(wait.id).status, 'canceled');
  w.done();
});

test('look around runs read-only and unattended in its own chat, once per slot, and ends when its chat goes quiet', async () => {
  const w = world();
  await w.service.tickRuns();
  assert.equal(w.store.runs.list(w.bot.id).length, 0, 'off by default');
  w.service.setSettings(w.bot.id, { lookAround: { on: true, focus: 'CI' } });
  w.service.suggest(w.bot.id, 'Dismissed one');
  const s = w.store.suggestions.list(w.bot.id)[0];
  w.service.dismissSuggestion(w.bot.id, s.id);
  await w.service.tickRuns();
  const run = w.store.runs.last(w.bot.id, 'look');
  assert.equal(run.status, 'running');
  assert.equal(w.opened.at(-1).permission, 'read-only');
  assert.equal(w.opened.at(-1).meta.botRole, 'look');
  assert.deepEqual(w.marked.at(-1), { chatId: run.chatId, scheduled: UNATTENDED });
  assert.match(JSON.stringify(w.sent.at(-1)), /Look for: CI.*Dismissed one/);
  assert.equal(w.service.roleOfChat(run.chatId), 'look');
  assert.equal(
    w.service.state().bots[0].chats.some((c: any) => c.chatId === run.chatId),
    false,
    'a run is not a chat',
  );
  await w.service.tickRuns();
  assert.equal(w.store.runs.list(w.bot.id).filter((r: any) => r.kind === 'look').length, 1, 'one at a time');
  w.working.add(run.chatId);
  w.tick(RUN_GRACE_MS + 1);
  await w.service.tickRuns();
  assert.equal(w.store.runs.get(run.id).status, 'running', 'still working');
  w.working.delete(run.chatId);
  await w.service.tickRuns();
  assert.equal(w.store.runs.get(run.id).status, 'done');
  await assert.rejects(w.service.runNow(w.bot.id, 'other'), /look around or a tidy-up/);
  w.done();
});

test('a run that cannot start is recorded as failed; one running too long fails; Run now refuses a second', async () => {
  const w = world();
  w.failSends(true);
  const failed = await w.service.runNow(w.bot.id, 'look');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.note, 'The message could not be sent.');
  w.failSends(false);
  const run = await w.service.runNow(w.bot.id, 'look');
  await assert.rejects(w.service.runNow(w.bot.id, 'look'), /already running/);
  w.working.add(run.chatId);
  w.tick(RUN_TIMEOUT_MS + 1);
  await w.service.tickRuns();
  assert.equal(w.store.runs.get(run.id).status, 'failed');
  assert.equal(w.service.runs(w.bot.id).length, 2);
  // a paused bot ends its runs but starts none
  w.service.updateBot(w.bot.id, { paused: true });
  w.service.setSettings(w.bot.id, { lookAround: { on: true } });
  await w.service.tickRuns();
  assert.equal(w.service.runs(w.bot.id).length, 2);
  w.done();
});

test('a tidy-up runs after a night with chats, applies checked operations with one Undo, and refuses outside its run', async () => {
  const w = world({ at: new Date(2026, 11, 2, 2).getTime() });
  const { chatId: home } = await w.service.openChat(w.bot.id, 'home');
  const memory =
    '# Memory\n\n- 2026-12-01 Uses pnpm\n- 2026-12-01 The web app uses pnpm\n- Always ask first\n- 2026-11-30 a\n- 2026-11-30 b\n- 2026-11-30 c\n- 2026-11-30 d\n- 2026-11-30 e\n- 2026-11-30 f\n- 2026-11-30 g\n' +
    Array.from({ length: 55 }, (_, i) => `- 2026-11-29 filler ${i}\n`).join('');
  fs.writeFileSync(path.join(w.root, w.bot.slug, 'MEMORY.md'), memory);
  assert.throws(() => w.service.tidyMemory(w.bot.id, home, []), /Only a tidy-up run/);
  w.tick(2 * 3_600_000);
  await w.service.tickRuns();
  const run = w.store.runs.last(w.bot.id, 'tidy');
  assert.equal(run.status, 'running');
  assert.match(JSON.stringify(w.sent.at(-1)), /bot_memory_tidy.*L1 - 2026-12-01 Uses pnpm/);
  const out = w.service.tidyMemory(w.bot.id, run.chatId, [
    { op: 'merge', lines: ['L1', 'L2'], keep: 'L2' },
    { op: 'demote', lines: ['L4'], topic: 'notes' },
    { op: 'retire', line: 'L3', reason: 'stale' },
  ]);
  assert.deepEqual(out, { moved: 2, applied: 2, skipped: ["an owner's or undated line"] });
  const folder = path.join(w.root, w.bot.slug);
  assert.doesNotMatch(fs.readFileSync(path.join(folder, 'MEMORY.md'), 'utf8'), /Uses pnpm\n|- 2026-11-30 a\n/);
  assert.match(fs.readFileSync(path.join(folder, 'memory', 'archive.md'), 'utf8'), /Uses pnpm/);
  assert.match(fs.readFileSync(path.join(folder, 'memory', 'notes.md'), 'utf8'), /2026-11-30 a/);
  assert.equal(w.store.runs.get(run.id).status, 'done');
  assert.throws(() => w.service.tidyMemory(w.bot.id, run.chatId, []), /Only a tidy-up run/);
  const entry = w.store.memory.list(w.bot.id).find((e: any) => e.action === 'tidy');
  assert.equal(entry.fact, 'Tidy-up moved 2 lines');
  w.service.undoMemory(w.bot.id, entry.id);
  assert.equal(fs.readFileSync(path.join(folder, 'MEMORY.md'), 'utf8'), memory);
  assert.throws(() => w.service.undoMemory(w.bot.id, entry.id), /already undone/);
  // tonight's run is done: no second one until the next night
  await w.service.tickRuns();
  assert.equal(w.store.runs.list(w.bot.id).filter((r: any) => r.kind === 'tidy').length, 1);
  w.done();
});

test('a tidy-up that moves nothing records no history, and one whose file changed since cannot be undone', async () => {
  const w = world();
  const folder = path.join(w.root, w.bot.slug);
  fs.writeFileSync(path.join(folder, 'MEMORY.md'), '- 2026-12-01 x\n- 2026-12-01 y\n- 2026-12-01 z\n- 2026-12-01 w\n- 2026-12-01 v\n');
  const run = await w.service.runNow(w.bot.id, 'tidy');
  assert.deepEqual(w.service.tidyMemory(w.bot.id, run.chatId, []), { moved: 0, applied: 0, skipped: [] });
  assert.equal(w.store.memory.list(w.bot.id).filter((e: any) => e.action === 'tidy').length, 0);
  const again = await w.service.runNow(w.bot.id, 'tidy');
  fs.writeFileSync(path.join(folder, 'memory.keep'), '');
  w.service.tidyMemory(w.bot.id, again.chatId, [{ op: 'retire', line: 'L1', reason: 'stale' }]);
  const entry = w.store.memory.list(w.bot.id).find((e: any) => e.action === 'tidy');
  fs.appendFileSync(path.join(folder, 'MEMORY.md'), '- 2026-12-02 new\n');
  assert.throws(() => w.service.undoMemory(w.bot.id, entry.id), /changed since that tidy-up/);
  w.done();
});

test('a handed chat gets an item, tells its bot each time it finishes a turn, and stops with its item or chat', async () => {
  const w = world();
  w.records.set('chat-1', { segments: [{ kind: 'codex' }], updatedAt: 5, meta: {} });
  await assert.rejects(w.service.handChat(w.bot.id, 'missing'), /not here any more/);
  const { chatId: home } = await w.service.openChat(w.bot.id, 'home');
  await assert.rejects(w.service.handChat(w.bot.id, home), /cannot be handed/);
  const { item, wait } = await w.service.handChat(w.bot.id, 'chat-1', { title: 'Fix login', goal: 'merged by Friday' });
  assert.equal(item.title, 'Follow: Fix login');
  assert.equal(item.doneMeans, 'merged by Friday');
  assert.equal(item.source, 'handed');
  assert.deepEqual(item.links ?? w.store.items.links(item.uid), [{ kind: 'session', ref: 'chat-1', at: item.createdAt }]);
  assert.match(JSON.stringify(w.sent.at(-1)), /handed you a chat to follow: \\"Fix login\\".*goal: merged by Friday/);
  await assert.rejects(w.service.handChat(w.bot.id, 'chat-1'), /already follows/);
  const before = w.sent.length;
  await w.service.checkHanded();
  assert.equal(w.sent.length, before, 'nothing new');
  w.records.get('chat-1').updatedAt = 10;
  w.working.add('chat-1');
  await w.service.checkHanded();
  assert.equal(w.sent.length, before, 'still working');
  w.working.delete('chat-1');
  await w.service.checkHanded();
  assert.match(JSON.stringify(w.sent.at(-1)), /finished a turn/);
  assert.equal(w.store.waits.get(wait.id).spec.seenAt, 10);
  // a send that fails is reported and tried at the next look
  w.records.get('chat-1').updatedAt = 11;
  w.failSends(true);
  await w.service.checkHanded();
  assert.match(w.errors.at(-1)!.message, /send failed/);
  w.failSends(false);
  // a paused bot hears nothing
  w.service.updateBot(w.bot.id, { paused: true });
  await w.service.checkHanded();
  w.service.updateBot(w.bot.id, { paused: false });
  w.records.get('chat-1').meta.archived = 1;
  await w.service.checkHanded();
  assert.match(JSON.stringify(w.sent.at(-1)), /archived or deleted/);
  assert.equal(w.store.waits.get(wait.id).status, 'fired');
  // a closed item ends the following without a word
  w.records.set('chat-2', { segments: [{ kind: 'codex' }], updatedAt: 1, meta: {} });
  const second = await w.service.handChat(w.bot.id, 'chat-2');
  assert.equal(second.item.title, 'Follow: A chat you handed over');
  w.service.closeItem(w.bot.id, second.item.number, { note: 'done' });
  await w.service.checkHanded();
  assert.equal(w.store.waits.get(second.wait.id).outcome, 'item closed');
  w.done();
});

test('settings merge into what the bot had, every value checked', () => {
  const w = world();
  const saved = w.service.setSettings(w.bot.id, { lookAround: { on: true, everyHours: 2 }, note: 'kept' });
  assert.equal(saved.settings.lookAround.on, true);
  assert.equal(saved.settings.note, 'kept');
  const again = w.service.setSettings(w.bot.id, { lookAround: { everyHours: 99 } });
  assert.equal(again.settings.lookAround.on, true);
  assert.equal(again.settings.lookAround.everyHours, 4);
  assert.equal(w.service.setSettings(w.bot.id).settings.lookAround.on, true);
  w.done();
});
