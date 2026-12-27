// What a room of bots says about each member under its messages: answering, waiting on an approval, paused, not reached (with the cause, also after a restart), or finished without posting; and nothing once it answered or its owner spoke again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { botsWorld as world } from './support/botsWorld.ts';

const require = createRequire(import.meta.url);
const { createBotGroups } = require('../electron/molly/groups.cjs');

const groupsOf = (w: any, more: object = {}) =>
  createBotGroups({
    ...w.service.internals,
    peers: () => null,
    broadcast: (c: string) => w.broadcasts.push(c),
    now: w.now,
    onError: (e: Error) => w.errors.push(e),
    ...more,
  });

function room(w: any = world()) {
  const a = w.service.createBot({ name: 'Molly' });
  const b = w.service.createBot({ name: 'Scout' });
  const groups = groupsOf(w);
  const g = groups.create({ name: 'Ship', botIds: [a.id, b.id] });
  const state = (from: any = groups) => Object.fromEntries(from.view()[0].listening.map((m: any) => [m.name, m.state]));
  const chats = () => Object.fromEntries(groups.view()[0].members.map((m: any) => [m.name, m.chatId]));
  const says = (bot: any, text: string, more: object = {}) =>
    w.store.groups.say({ groupId: g.id, author: bot.id, text, depth: 1, paused: false, ...more });
  return { w, a, b, g, groups, state, chats, says };
}

test('each member a message was meant for is answering, then waiting on an approval or finished without posting', async () => {
  const { w, groups, g, state, chats } = room();
  assert.deepEqual(state(), {}, 'nothing said, nothing waited for');
  await groups.post(g.id, 'Plan it');
  assert.deepEqual(state(), { Molly: 'answering', Scout: 'answering' }, 'just told: it is answering');
  w.tick(10_000);
  assert.deepEqual(state(), { Molly: 'silent', Scout: 'silent' }, 'finished without posting');
  w.state.working.add(chats().Molly);
  w.state.awaiting.add(chats().Scout);
  assert.deepEqual(state(), { Molly: 'answering', Scout: 'approval' });
  // a chat of its own that is gone: it is not working on anything
  w.state.working.clear();
  w.state.awaiting.clear();
  for (const id of Object.values(chats())) w.deleted.add(id as string);
  assert.deepEqual(state(), { Molly: 'silent', Scout: 'silent' });
  w.done();
});

test('a member that answered is not called silent when another one speaks after it', async () => {
  const { w, a, b, groups, g, state, says } = room();
  await groups.post(g.id, 'Plan it');
  w.tick(10_000);
  says(a, 'I take the page');
  assert.deepEqual(state(), { Scout: 'silent' }, 'only the one that has not answered');
  says(b, 'I take the tests');
  assert.deepEqual(state(), {}, 'both answered');
  // a hand-off is meant for the member it names, and only for that one
  says(a, '@scout over to you');
  assert.deepEqual(state(), { Scout: 'answering' });
  w.tick(10_000);
  assert.deepEqual(state(), { Scout: 'silent' });
  // the owner said something else since, to the other one: the old silence is history
  w.service.updateBot(a.id, {});
  groups.update(g.id, { replies: 'mentioned' });
  await groups.post(g.id, '@molly and now?');
  w.tick(10_000);
  assert.deepEqual(state(), { Molly: 'silent' });
  w.done();
});

test('hand-offs that paused wait for no one', () => {
  const { w, a, state, says } = room();
  says(a, '@scout over to you', { depth: 99, paused: true });
  assert.deepEqual(state(), {});
  w.done();
});

test('a paused member says so instead of looking as if it answered nothing', async () => {
  const { w, b, groups, g, state } = room();
  w.service.updateBot(b.id, { paused: true });
  await groups.post(g.id, 'Plan it');
  w.tick(10_000);
  assert.deepEqual(state(), { Molly: 'silent', Scout: 'paused' });
  assert.equal(w.sent.length, 1, 'only the other one was told');
  w.done();
});

test('a member whose agent refused the message was not reached: the room says why, also after a restart, until the next message reaches it', async () => {
  const { w, a, groups, g, state } = room();
  w.state.failSend = 'Not logged in. Please run /login';
  const posted = await groups.post(g.id, 'Plan it');
  assert.deepEqual(state(), { Molly: 'missed', Scout: 'missed' });
  assert.equal(groups.view()[0].listening[0].cause, "The bot's agent is signed out.");
  assert.equal(w.service.state().bots[0].agentProblem, 'signed-out');
  assert.equal(w.errors.length, 2, 'noted, never thrown at the owner who spoke');
  assert.ok(posted.id);
  // the app opened again over the same store
  const again = groupsOf(w);
  assert.deepEqual(state(again), { Molly: 'missed', Scout: 'missed' });
  w.state.failSend = false;
  w.state.working.clear();
  await groups.post(g.id, 'Once more');
  assert.deepEqual(state(), { Molly: 'answering', Scout: 'answering' });
  assert.equal(w.service.state().bots[0].agentProblem, null);
  assert.ok(a);
  w.done();
});

test('the page reads a room again when a member’s turn starts or ends, and for no other chat', async () => {
  const { w, groups, g, chats } = room();
  await groups.post(g.id, 'Plan it');
  const { chatId } = await w.service.openChat(w.service.list()[0].id, 'home');
  const member = chats().Molly;
  const told = () => w.broadcasts.filter((c: any) => (c.channel ?? c) === 'molly:changed').length;
  const before = told();
  w.turn(chatId, true);
  w.turn('some-other-chat', true);
  assert.equal(told(), before);
  w.turn(member, true);
  w.turn(member, false);
  assert.equal(told(), before + 2);
  w.state.on = false;
  w.turn(member, true);
  assert.equal(told(), before + 2, 'nothing while Bots are off');
  w.done();
});

test('a turn that began and ended inside the grace settles the line at once: silent when it completed, failed when it did not', async () => {
  const { w, groups, g, state, chats } = room();
  await groups.post(g.id, 'Plan it');
  assert.deepEqual(state(), { Molly: 'answering', Scout: 'answering' });
  w.broadcasts.length = 0;
  w.turn(chats().Molly, true);
  w.turn(chats().Molly, false);
  groups.turnEnded(chats().Molly, { completed: true });
  groups.turnEnded(chats().Scout, { completed: false });
  assert.deepEqual(state(), { Molly: 'silent', Scout: 'failed' }, 'no waiting for the grace to run out');
  assert.ok(w.broadcasts.includes('molly:changed'), 'the page reads again');
  assert.equal(groups.view()[0].listening[1].chatId, chats().Scout);
  // a turn that ended before the next message says nothing about it
  w.tick(1000);
  await groups.post(g.id, 'And now?');
  assert.deepEqual(state(), { Molly: 'answering', Scout: 'answering' });
  w.done();
});

test('a message still waiting in the member’s queue keeps it answering, unless a pause holds it', async () => {
  const { w, groups, g, state, chats } = room();
  await groups.post(g.id, 'Plan it');
  groups.turnEnded(chats().Molly, { completed: true });
  groups.turnEnded(chats().Scout, { completed: true });
  w.queues.set(chats().Molly, [{ id: 'q1' }]);
  assert.deepEqual(state(), { Molly: 'answering', Scout: 'silent' });
  w.state.paused.add(chats().Molly);
  assert.deepEqual(state(), { Molly: 'silent', Scout: 'silent' });
  w.done();
});

test('the page is told to read again when the grace ends, and never after Bots go off', async () => {
  const set: { fn: () => void; ms: number; unref: number; cleared: boolean }[] = [];
  const w = world();
  w.service.createBot({ name: 'Molly' });
  w.service.createBot({ name: 'Scout' });
  const groups = groupsOf(w, {
    setTimer: (fn: () => void, ms: number) => {
      const t = { fn, ms, unref: 0, cleared: false };
      set.push(t);
      return Object.assign(t, { unref: () => void (t.unref += 1) });
    },
    clearTimer: (t: any) => void (t.cleared = true),
  });
  const ids = w.service.list().map((b: any) => b.id);
  const g = groups.create({ name: 'Ship', botIds: ids });
  await groups.post(g.id, 'Plan it');
  assert.equal(set.length, 2, 'one for each member told');
  assert.equal(set[0].ms, 5001);
  w.broadcasts.length = 0;
  set[0].fn();
  assert.deepEqual(w.broadcasts, ['molly:changed']);
  groups.stop();
  assert.equal(set[0].cleared, false, 'a timer that ran is not cleared twice');
  assert.equal(set[1].cleared, true);
  w.done();
});

test('a turn ending in a chat of no room, or while Bots are off, is not remembered', async () => {
  const { w, groups, g, state, chats } = room();
  await groups.post(g.id, 'Plan it');
  w.broadcasts.length = 0;
  groups.turnEnded('some-other-chat', { completed: true });
  assert.deepEqual(w.broadcasts, []);
  groups.turnEnded(chats().Molly);
  assert.equal(state().Molly, 'failed', 'a turn with no word of completing did not complete');
  groups.stop();
  assert.equal(state().Molly, 'answering', 'stopping forgets it');
  const molly = chats().Molly;
  w.state.on = false;
  w.broadcasts.length = 0;
  assert.doesNotThrow(() => groups.turnEnded(molly, { completed: true }));
  assert.deepEqual(w.broadcasts, [], 'Bots off: nothing is read');
  w.done();
});

test('a failing turn of a bot chat is noted for the bot: its Home Chat, room and worker chats alike, and cleared as before', async () => {
  const { createAgentFailing } = require('../electron/molly/agentFailing.cjs');
  const { w, a, groups, g, chats } = room();
  const failing = createAgentFailing({ ...w.service.internals, broadcast: (c: string) => w.broadcasts.push(c) });
  const problem = () => w.service.state().bots[0].agentProblem;
  await groups.post(g.id, 'Plan it');
  w.broadcasts.length = 0;
  failing(chats().Molly, { signal: 'usageLimitExceeded', message: 'x' });
  assert.equal(problem(), 'usage-limit');
  assert.deepEqual(w.broadcasts, ['molly:changed']);
  failing(chats().Molly, { signal: 'usageLimitExceeded' });
  assert.equal(w.broadcasts.length, 1, 'nothing new, nothing to read again');
  failing(chats().Molly, { message: 'Not logged in. Please run /login' });
  assert.equal(problem(), 'signed-out');
  failing(chats().Molly, { message: 'a plain failure' });
  assert.equal(problem(), 'signed-out', 'another failure says nothing about the agent');
  failing('a-chat-of-no-bot', { signal: 'usageLimitExceeded' });
  failing(chats().Molly, undefined as any);
  const home = (await w.service.openChat(a.id, 'home')).chatId;
  w.turn(home, true);
  w.service.turnEnded(home, { completed: true });
  assert.equal(problem(), null, 'a turn that completes clears it');
  w.state.on = false;
  w.broadcasts.length = 0;
  assert.doesNotThrow(() => failing(home, { signal: 'usageLimitExceeded' }));
  assert.deepEqual(w.broadcasts, [], 'Bots off: nothing noted');
  w.done();
});

test('a member with no chat of its own yet is not read as queued, and a hand-off between bots also reads the page again after the grace', async () => {
  const w = world();
  const a = w.service.createBot({ name: 'Molly' });
  const b = w.service.createBot({ name: 'Scout' });
  const c = w.service.createBot({ name: 'Rook' });
  const timers: number[] = [];
  const passed: any[] = [];
  const groups = groupsOf(w, {
    peers: () => ({
      data: { messages: [] },
      send: async (_from: string, o: any) => (passed.push(o), { id: 1, delivery: passed.length > 1 ? 'held' : 'sent' }),
    }),
    setTimer: (_fn: () => void, ms: number) => (timers.push(ms), { unref() {} }),
  });
  const g = groups.create({ name: 'Ship', botIds: [a.id, b.id] });
  await groups.post(g.id, 'Plan it');
  w.tick(10_000);
  groups.update(g.id, { botIds: [a.id, b.id, c.id] });
  const rook = groups.view()[0].listening.find((m: any) => m.name === 'Rook');
  assert.equal(rook?.chatId, null, 'a member with no chat yet has none to open');
  assert.notEqual(rook?.state, 'answering', 'and its turn is not guessed');
  const from = groups.view()[0].members[0].chatId;
  timers.length = 0;
  await groups.botPost(a.id, from, '@scout over to you');
  assert.deepEqual(timers, [5001], 'told by a peer message: the page reads again after the grace');
  await groups.botPost(a.id, from, '@scout again');
  assert.deepEqual(timers, [5001], 'held for the owner: nothing runs yet, nothing to read again');
  assert.equal(passed.length, 2);
  w.done();
});
