// Bots as a Labs feature, behind the service: a request's chat sees only its own thread's items; with requests from outside off nothing is read; a bot's agent change moves its Home Chat; deleting a bot hides no chat; an undelivered wait waits for the owner with its real cause; the nightly tidy-up runs only for memory that is worth it.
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
const { registerMollyTools } = require('../electron/molly/tools.cjs');
const { createAskIntake } = require('../electron/molly/asks/intake.cjs');
const { Registry } = require('../electron/capabilities/contract/registry.cjs');
const { plainCause } = require('../electron/molly/undelivered.cjs');
const { setBotContextProvider, botContextFor } = require('../electron/molly/contract/context.cjs');
const { memoryWorthTidy, TIDY_MIN_LINES } = require('../shared/molly/settings.mjs');

function world(o: { moveHome?: any; agentName?: any; failSend?: { on: boolean }; at?: number; readPr?: any } = {}) {
  let seq = 0;
  let clock = o.at ?? new Date(2026, 11, 2, 10).getTime();
  const now = () => clock;
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const store = createStore({ db, now, newId: () => `id-${++seq}` });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bots-labs-'));
  const records = new Map<string, any>();
  const sent: any[] = [];
  const errors: Error[] = [];
  const fail = o.failSend ?? { on: false };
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
  const service = createMolly({
    enabled: () => true,
    openStore: () => store,
    dir: root,
    root,
    chats,
    chatStarter: {
      startCodex(_cwd: string, _wt: any, options: any) {
        const id = `chat-${++seq}`;
        chats.patchMeta(id, options.meta);
        return id;
      },
      startClaude(_cwd: string, _wt: any, options: any) {
        const id = `chat-${++seq}`;
        chats.patchMeta(id, options.meta);
        records.get(id).segments = [{ kind: 'claude', nativeId: id }];
        return id;
      },
    },
    controller: { state: { get: () => ({ turn: 'idle', queue: [] }) } },
    send: async (chatId: string, item: any) => {
      if (fail.on) return refusedSend(item);
      sent.push({ chatId, text: JSON.stringify(item) });
      return { action: 'started' };
    },
    prefs: () => ({ defaultHarness: 'codex', model: null, permission: 'default' }),
    broadcast: () => {},
    fsOps: fs,
    now,
    newId: () => `id-${++seq}`,
    confinesRequests: () => true,
    moveHome: o.moveHome,
    agentName: o.agentName,
    ...(o.readPr ? { readPr: o.readPr } : {}),
    onError: (e: Error) => errors.push(e),
  });
  const registry = new Registry();
  registerMollyTools(registry, { service, owner: (ctx: any) => ctx.chatId });
  const bot = service.createBot({ name: 'Molly' });
  return {
    service,
    store,
    registry,
    records,
    sent,
    errors,
    bot,
    root,
    fail,
    tick: (ms: number) => (clock += ms),
    done: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

const call = async (w: any, chatId: string, name: string, args: any = {}) => {
  const r = await w.registry.invoke(chatId, 's', name, args);
  const blocks = (r.content ?? []).map((c: any) => c.text ?? '');
  return { ok: r.ok, text: blocks.join(''), blocks };
};

test("a request's chat lists and shows only items made from or linked to its own thread, and comments on no other", async () => {
  const w = world();
  const s = w.store;
  const { chatId } = await w.service.internals.botChats.open(w.bot, 'ask');
  const other = await w.service.internals.botChats.open(w.bot, 'ask');
  const home = (await w.service.openChat(w.bot.id, 'home')).chatId;
  const thread = 'https://github.com/a/b/issues/1';
  const ask = s.asks.add({
    id: 'a1',
    botId: w.bot.id,
    source: 'github',
    externalId: 'e1',
    threadKey: thread,
    threadUrl: thread,
    actor: 'x',
    text: 't',
    status: 'accepted',
  });
  s.asks.setStatus(ask.id, 'accepted', chatId);
  w.service.addItem(w.bot.id, { title: 'Private plan' }); // 1: the owner's
  w.service.addItem(w.bot.id, { title: 'Login 500s' }); // 2: linked to the thread
  w.service.addItem(w.bot.id, { title: 'Linked to its chat' }); // 3
  w.service.addItem(w.bot.id, { title: 'Linked to another thread' }); // 4
  w.service.linkItem(w.bot.id, 2, 'url', thread);
  w.service.linkItem(w.bot.id, 3, 'session', chatId);
  w.service.linkItem(w.bot.id, 4, 'url', 'https://github.com/a/b/issues/9');
  const listed = (await call(w, chatId, 'bot_item_list')).blocks.map((b: string) => JSON.parse(b));
  assert.deepEqual(listed.map((i: any) => i.number).sort(), [2, 3]);
  assert.equal((await call(w, chatId, 'bot_item_show', { number: 2 })).ok, true);
  const hidden = await call(w, chatId, 'bot_item_show', { number: 1 });
  const missing = await call(w, chatId, 'bot_item_show', { number: 99 });
  assert.equal(hidden.ok, false);
  assert.equal(hidden.text, missing.text, 'a hidden item reads as a missing one');
  assert.equal((await call(w, chatId, 'bot_item_comment', { number: 1, text: 'hi' })).ok, false);
  assert.equal((await call(w, chatId, 'bot_item_comment', { number: 2, text: 'hi' })).ok, true);
  // another request's chat has no thread of its own: it sees nothing
  assert.deepEqual(
    (await call(w, other.chatId, 'bot_item_list')).blocks.map((b: string) => JSON.parse(b)),
    [],
  );
  // the bot's own chat sees every item
  assert.equal((await call(w, home, 'bot_item_list')).blocks.length, 4);
  // an item made in the request's own chat is its own
  w.store.items.add({ botId: w.bot.id, chatId, title: 'Made here' });
  assert.equal((await call(w, chatId, 'bot_item_list')).blocks.map((b: string) => JSON.parse(b)).length, 3);
  w.done();
});

test('with requests from GitHub, Linear and Slack off, no source is read, polled, pushed to or drained', async () => {
  const w = world();
  const reads: string[] = [];
  const source = (name: string) => ({
    read: async () => (reads.push(name), { events: [], notices: [], cursor: {} }),
    done: async () => reads.push(`${name}:done`),
    reply: async () => reads.push(`${name}:reply`),
  });
  const intake = createAskIntake({
    ...w.service.internals,
    enabled: () => true,
    setSettings: (id: string, patch: any) => w.service.setSettings(id, patch),
    broadcast: () => {},
    onError: (e: Error) => w.errors.push(e),
    sources: { github: source('github'), linear: source('linear'), slack: source('slack'), webhook: source('webhook') },
    // what the app wires with molly.asks and molly.slack both off
    sourceOn: () => false,
  });
  // a bot that listens and one with an event automation: the reasons a source would be read
  w.service.setSettings(w.bot.id, {
    asks: { mode: 'on', github: ['alice'] },
    events: [{ id: 'e', source: 'github', event: 'mention', prompt: 'look' }],
  });
  await intake.poll();
  assert.deepEqual(reads, []);
  assert.equal(
    await intake.push('slack', { botId: w.bot.id, text: 'hello', actor: 'U1', threadKey: 't', externalId: 'x', replyTo: {} }),
    null,
  );
  const timers = intake.start();
  timers();
  assert.deepEqual(reads, []);
  assert.equal(w.store.asks.list(w.bot.id).length, 0);
  assert.equal(w.sent.length, 0);
  w.done();
});

test('the nightly tidy-up is worth running only for 60 lines or more that changed since the last one', async () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `- 2026-11-0${(i % 9) + 1} fact ${i}`).join('\n');
  assert.equal(TIDY_MIN_LINES, 60);
  assert.equal(memoryWorthTidy(lines(59), null), false);
  assert.equal(memoryWorthTidy(lines(60), null), true);
  assert.equal(memoryWorthTidy(lines(60), lines(60)), false, 'as the last tidy-up left it');
  assert.equal(memoryWorthTidy(lines(61), lines(60)), true);
  assert.equal(memoryWorthTidy(undefined, null), false);

  const w = world({ at: new Date(2026, 11, 2, 2).getTime() });
  const { chatId } = await w.service.openChat(w.bot.id, 'home');
  assert.ok(chatId);
  const file = path.join(w.root, w.bot.slug, 'MEMORY.md');
  const tidyRuns = () => w.store.runs.list(w.bot.id).filter((r: any) => r.kind === 'tidy').length;
  // a day with chats, but little memory
  fs.writeFileSync(file, lines(5));
  w.tick(2 * 3_600_000);
  await w.service.tickRuns();
  assert.equal(tidyRuns(), 0, 'little memory costs nothing at night');
  // memory has grown: tonight it runs, and ends done
  fs.writeFileSync(file, lines(70));
  await w.service.tickRuns();
  assert.equal(tidyRuns(), 1);
  const run = w.store.runs.last(w.bot.id, 'tidy');
  w.service.tidyMemory(w.bot.id, run.chatId, []);
  // the next night, memory is as the tidy-up left it: nothing runs even after a chat moved
  w.tick(24 * 3_600_000);
  w.records.get(chatId).updatedAt = new Date(2026, 11, 3, 12).getTime();
  await w.service.tickRuns();
  assert.equal(tidyRuns(), 1);
  // and once it changed, it runs again
  fs.writeFileSync(file, `${lines(70)}\n- 2026-12-03 one more`);
  await w.service.tickRuns();
  assert.equal(tidyRuns(), 2);
  // a tidy-up whose chat ended without calling its tool also remembers what it saw
  w.tick(61_000);
  await w.service.tickRuns();
  assert.equal(w.store.runs.last(w.bot.id, 'tidy').status, 'done');
  assert.equal(w.store.setting.get(`tidy:left:${w.bot.id}`) !== null, true);
  w.done();
});

test('a failed look-around says why in words, never the raw error', async () => {
  const w = world();
  w.fail.on = true;
  const run = await w.service.runNow(w.bot.id, 'look');
  assert.equal(run.status, 'failed');
  assert.equal(run.note, "The bot's agent would not start.");
  assert.doesNotMatch(run.note, /took too long/);
  assert.equal(plainCause({ message: 'You\u2019ve hit your limit' }) !== '', true);
  assert.equal(plainCause({ message: "You're out of usage credits" }), "The bot's agent is out of usage.");
  assert.equal(plainCause({ message: 'Please run /login' }), "The bot's agent is signed out.");
  assert.equal(plainCause({ code: 'chat_gone' }), 'Its chat is gone.');
  assert.equal(plainCause(new Error('boom')), 'The message could not be sent.');
  assert.equal(plainCause(null), 'The message could not be sent.');
  w.done();
});

test('a wait that cannot be delivered after its tries waits under Needs you with its cause, and Try again sends it', async () => {
  const w = world();
  const { chatId } = await w.service.openChat(w.bot.id, 'home');
  const wait = w.service.addWait(w.bot.id, { when: '10m', prompt: 'Check the build' });
  assert.ok(chatId);
  w.tick(11 * 60_000);
  w.fail.on = true;
  for (let i = 0; i < 4; i++) await w.service.tick();
  const stuck = w.store.waits.get(wait.id);
  assert.equal(stuck.status, 'open', 'never just canceled');
  assert.equal(stuck.attempts, 3, 'it stopped trying');
  assert.equal(stuck.spec.undelivered.cause, "The bot's agent would not start.");
  assert.equal(w.service.state().bots[0].waits.filter((x: any) => x.spec.undelivered).length, 1);
  // the cause is gone: Try again sends it at once
  w.fail.on = false;
  w.service.retryWait(w.bot.id, wait.id);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(w.store.waits.get(wait.id).status, 'fired');
  assert.throws(() => w.service.retryWait(w.bot.id, 'nope'), /No such wait/);
  // a wait that is not stuck is left as it is
  const fresh = w.service.addWait(w.bot.id, { when: '2h', prompt: 'Later' });
  assert.equal(w.service.retryWait(w.bot.id, fresh.id).id, fresh.id);
  w.done();
});

test('a pull-request wake that cannot be sent waits for the owner too, and is not tried again every minute', async () => {
  const pr = 'https://github.com/acme/app/pull/12';
  let read: any = { state: 'OPEN', head: 'h1', pending: 1, checks: 1, checksPassed: false, mergeable: 'MERGEABLE', events: [] };
  const w = world({ readPr: async () => read });
  const { chatId } = await w.service.openChat(w.bot.id, 'home');
  const wait = w.service.watchPr(w.bot.id, chatId, { url: pr });
  await w.service.checkPrs();
  read = { ...read, state: 'MERGED' };
  w.fail.on = true;
  await w.service.checkPrs();
  await w.service.checkPrs();
  assert.equal(w.store.waits.get(wait.id).spec.undelivered, undefined, 'two failed tries are not enough');
  await w.service.checkPrs();
  const stuck = w.store.waits.get(wait.id);
  assert.equal(stuck.status, 'open');
  assert.equal(stuck.spec.undelivered.cause, "The bot's agent would not start.");
  const tries = w.sent.length;
  w.fail.on = false;
  await w.service.checkPrs();
  assert.equal(w.sent.length, tries, 'not sent again while it waits for Try again');
  w.service.retryWait(w.bot.id, wait.id);
  await w.service.checkPrs();
  assert.equal(w.store.waits.get(wait.id).status, 'fired');
  w.done();
});

test("changing a bot's agent moves its Home Chat at its next message through the app's switch, or says why it stays", async () => {
  const moves: any[] = [];
  const w = world({
    agentName: (kind: string) => (kind === 'acp:kimi' ? 'Kimi' : kind),
    moveHome: async (chatId: string, to: any) => {
      moves.push({ chatId, to });
      if (to.harness === 'acp:kimi') throw Object.assign(new Error('acp:kimi can’t take a session now.'), { code: 'unavailable' });
      if (to.harness === 'codex') return;
      if (to.harness === 'claude') return;
      throw new Error('internal /Users/x/stack trace');
    },
  });
  // no Home Chat yet: nothing to move
  assert.equal(await w.service.followHarness(w.bot.id), null);
  const { chatId } = await w.service.openChat(w.bot.id, 'home');
  assert.equal(w.service.state().bots[0].homeMove, null, 'nothing pending while it is on the bot agent');
  w.service.updateBot(w.bot.id, { harness: 'claude' });
  assert.deepEqual(await w.service.followHarness(w.bot.id), { to: 'claude', error: null });
  assert.deepEqual(moves.at(-1), { chatId, to: { harness: 'claude', model: null, effort: null } });
  assert.deepEqual(w.service.state().bots[0].homeMove, { pending: true, error: null });
  // the next message moves it: the chat's own segment is on the new agent
  w.records.get(chatId).segments = [{ kind: 'claude', nativeId: 'n' }];
  assert.equal(w.service.state().bots[0].homeMove, null);
  // a refusal is said in place, in the app's own words
  w.service.updateBot(w.bot.id, { harness: 'acp:kimi' });
  await w.service.followHarness(w.bot.id);
  assert.deepEqual(w.service.state().bots[0].homeMove, { pending: false, error: 'Kimi can’t take a session now.' });
  // anything else is not shown raw
  w.service.updateBot(w.bot.id, { harness: 'acp:other' });
  await w.service.followHarness(w.bot.id);
  assert.equal(w.service.state().bots[0].homeMove.error, 'The switch could not be made.');
  // a stale note for an agent the bot has left is not shown
  w.service.updateBot(w.bot.id, { harness: 'claude' });
  assert.equal(w.service.state().bots[0].homeMove, null);
  w.done();
});

test('without the app switch the Home Chat stays and the page says so', async () => {
  const w = world();
  await w.service.openChat(w.bot.id, 'home');
  w.service.updateBot(w.bot.id, { harness: 'claude' });
  await w.service.followHarness(w.bot.id);
  assert.equal(w.service.state().bots[0].homeMove.error, 'The switch could not be made.');
  w.done();
});

test("the bot-context block goes to the Home Chat's new native session after the switch, once", async () => {
  const w = world();
  const { chatId } = await w.service.openChat(w.bot.id, 'home');
  const off = setBotContextProvider((id: string) => w.service.context(id));
  const first = botContextFor(chatId, { session: 'codex-thread' });
  assert.match(first, /Molly/);
  assert.equal(botContextFor(chatId, { session: 'codex-thread' }), null, 'sent once per native session');
  const next = botContextFor(chatId, { session: 'claude-session' });
  assert.match(next, /Molly/, 'the new native session is told who the bot is');
  assert.equal(botContextFor(chatId, { session: 'claude-session' }), null);
  off();
  w.done();
});

test('deleting a bot makes no chat vanish: they become ordinary archived chats, its waits end, its folder stays', async () => {
  const w = world();
  const home = (await w.service.openChat(w.bot.id, 'home')).chatId;
  const side = (await w.service.openChat(w.bot.id, 'side')).chatId;
  const ask = (await w.service.internals.botChats.open(w.bot, 'ask')).chatId;
  const other = w.service.createBot({ name: 'Scout' });
  const theirs = (await w.service.openChat(other.id, 'home')).chatId;
  w.service.setSettings(w.bot.id, {});
  const wait = w.service.addWait(w.bot.id, { when: '1h', prompt: 'later' });
  const repeat = w.service.schedule(w.bot.id, home, { every: 'daily 09:00', prompt: 'report' });
  w.store.groups.create({ id: 'g', name: 'Room', botIds: [w.bot.id, other.id] });
  const removed = await w.service.removeBot(w.bot.id);
  assert.equal(removed.archivedChats, 2);
  // the chat that answered someone outside stays tagged and hidden, with its limits
  assert.equal(w.records.get(ask).meta.bot, w.bot.id);
  assert.equal(w.records.get(ask).meta.archived ?? null, null);
  for (const id of [home, side]) {
    const meta = w.records.get(id).meta;
    assert.equal(meta.bot, null, 'no bot tags');
    assert.equal(meta.botRole, null);
    assert.equal(typeof meta.archived, 'number', 'in Archived chats');
  }
  assert.equal(w.records.get(theirs).meta.bot, other.id, "another bot's chats are left alone");
  assert.equal(w.records.get(theirs).meta.archived ?? null, null);
  assert.equal(w.store.bots.get(w.bot.id), null);
  assert.equal(w.store.waits.get(wait.id), null);
  assert.equal(w.store.waits.get(repeat.id), null);
  assert.deepEqual(
    w.store.groups.members('g').map((m: any) => m.botId ?? m.bot_id),
    [other.id],
    'the room drops it',
  );
  assert.equal(fs.existsSync(path.join(w.root, w.bot.slug)), true, 'its folder stays');
  // a chat that was archived already keeps its own archive time
  w.records.get(theirs).meta.archived = 5;
  await w.service.removeBot(other.id);
  assert.equal(w.records.get(theirs).meta.archived, 5);
  w.done();
});

test('the page reads a damaged or missing record of a Home Chat move as no move', async () => {
  const w = world({ moveHome: async () => undefined });
  await w.service.openChat(w.bot.id, 'home');
  const shown = () => w.service.state().bots[0].homeMove;
  assert.equal(shown(), null, 'no change, no move');
  w.store.setting.set(`home:move:${w.bot.id}`, '{not json');
  assert.equal(shown(), null);
  // a Home Chat whose agent is not known cannot be said to have moved
  w.store.setting.set(`home:move:${w.bot.id}`, JSON.stringify({ to: 'codex', error: null }));
  w.service.updateBot(w.bot.id, { harness: 'claude' });
  w.store.setting.set(`home:move:${w.bot.id}`, JSON.stringify({ to: 'claude', error: null }));
  for (const [, r] of w.records) r.segments = [];
  assert.deepEqual(shown(), { pending: true, error: null });
  w.done();
});

test('a switch the app refuses with no words of its own shows the plain ones, and a long refusal is not shown', async () => {
  const refuse = (error: any) => world({ moveHome: async () => Promise.reject(error) });
  const a = refuse(Object.assign(new Error('x'.repeat(200)), { code: 'unavailable' }));
  await a.service.openChat(a.bot.id, 'home');
  a.service.updateBot(a.bot.id, { harness: 'claude' });
  assert.equal((await a.service.followHarness(a.bot.id)).error, 'The switch could not be made.');
  a.done();
  const b = refuse(Object.assign(new Error('This session runs on another machine.'), { code: 'unavailable' }));
  const { chatId } = await b.service.openChat(b.bot.id, 'home');
  assert.ok(chatId);
  b.service.updateBot(b.bot.id, { harness: 'claude' });
  assert.equal((await b.service.followHarness(b.bot.id)).error, 'This session runs on another machine.');
  b.done();
  // a refusal that is no error at all is not shown either
  const odd = refuse(null);
  await odd.service.openChat(odd.bot.id, 'home');
  odd.service.updateBot(odd.bot.id, { harness: 'claude' });
  assert.equal((await odd.service.followHarness(odd.bot.id)).error, 'The switch could not be made.');
  odd.done();
  const none = world();
  none.service.updateBot(none.bot.id, { harness: 'claude' });
  assert.equal(await none.service.followHarness(none.bot.id), null, 'no Home Chat, nothing to move');
  none.done();
});
