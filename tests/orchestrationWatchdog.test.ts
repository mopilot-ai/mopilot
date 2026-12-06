// electron/session/orchestration/watchdog.cjs (flag sessions.watchdog): a linked session that may have stalled says so on its card and to the chat it reports to, at most once an hour, and nothing is stopped or answered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { watched } from './support/orchestration-watchdog.ts';

const require = createRequire(import.meta.url);
const { orchestrationView } = require('../electron/app/orchestration.cjs');
const { OrchestrationJournal } = require('../electron/session/orchestration/journal.cjs');
const { TICK_MS, QUIET_MS, CARD_MS, NOTE_EVERY_MS, REPEATS, LOOP_MS, FAILURES } = require('../electron/session/orchestration/watchdog.cjs');
const { stallWords } = await import('../shared/sideSessions.mjs');

test('the thresholds', () => {
  assert.deepEqual([REPEATS, LOOP_MS, FAILURES, QUIET_MS, CARD_MS, NOTE_EVERY_MS], [6, 600_000, 5, 3_600_000, 7_200_000, 3_600_000]);
});

test('the same call with the same result six times is a stall: card, parent note and wake while it still works', async (t) => {
  const h = await watched(t);
  h.repeat('same', 5);
  h.pass(3 * TICK_MS);
  assert.equal(h.stall(), undefined);
  h.command();
  assert.equal(h.stall().kind, 'loop');
  assert.deepEqual(orchestrationView(h.journal.data).children[h.id].stall, { kind: 'loop', at: h.clock.now(), slot: true });
  assert.equal(h.orch.list('top').sessions[0].may_be_stalled, stallWords('loop'));
  const [wake] = h.wakes();
  assert.match(wake, /"Audit" you started \(audit, .*\) may be stalled: the same tool call/);
  assert.match(wake, /has not stopped, retried or answered anything/);
  assert.match(wake, /A session you started may be stalled; the notes are above/);
  assert.equal(h.controller.state.get(h.id).turn, 'running', 'left alone');
  assert.ok(!h.log.some((l: any) => l[0] === 'stopChat'));
  // it goes on repeating: said once
  h.idleParent();
  h.orch.waking.clear();
  h.command();
  h.pass(2 * NOTE_EVERY_MS);
  assert.equal(h.wakes().length, 1);
  // a different result is progress: the stall is over
  h.command('different');
  assert.equal(h.stall(), undefined);
  assert.equal(h.orch.list('top').sessions[0].may_be_stalled, undefined);
});

test('five failures in a row, a success between them starting the count again', async (t) => {
  const h = await watched(t);
  for (let i = 0; i < 4; i++) h.command(`error ${i}`, 'failed');
  h.command('ok');
  for (let i = 0; i < 4; i++) h.command(`error ${i}`, 'failed');
  // a call the user declined is neither
  h.command('no', 'declined');
  assert.equal(h.stall(), undefined);
  h.command('error last', 'failed');
  assert.equal(h.stall().kind, 'failures');
  h.command('fixed');
  assert.equal(h.stall(), undefined);
});

test('a second distinct stall within the hour waits for it before the parent hears; one that ends first is never told', async (t) => {
  const h = await watched(t);
  h.states.set('top', { turn: 'running' });
  h.repeat();
  assert.equal(h.journal.parent('top').notes.length, 1);
  assert.equal(h.wakes().length, 0, 'the parent is busy');
  h.command('different');
  assert.equal(h.journal.parent('top').notes.length, 0, 'the unread note goes with the stall');
  h.repeat('again');
  assert.equal(h.stall().kind, 'loop', 'the card says so at once');
  assert.equal(h.journal.parent('top').notes.length, 0, 'the parent was told this hour');
  h.pass(h.journal.child(h.id).stallToldAt + NOTE_EVERY_MS - h.clock.now() - TICK_MS);
  assert.equal(h.journal.parent('top').notes.length, 0);
  h.pass(2 * TICK_MS);
  assert.equal(h.journal.parent('top').notes.length, 1);
  // the parent comes free: the next look tells it
  h.idleParent();
  h.pass(TICK_MS);
  assert.equal(h.wakes().length, 1);
  assert.equal(h.journal.parent('top').notes.length, 0);
});

test('a parent whose turn ends is told right away; a stopped parent keeps the note for the user', async (t) => {
  const h = await watched(t);
  h.states.set('top', { turn: 'running' });
  h.repeat();
  h.idleParent();
  h.hook('onFinished', { chatId: 'top', inputToken: null, text: 'ok', completed: true });
  assert.equal(h.wakes().length, 1);
  const g = await watched(t);
  g.journal.change((d: any) => (d.parents.top.held = true));
  g.repeat();
  g.pass(3 * TICK_MS);
  assert.equal(g.wakes().length, 0);
  assert.equal(g.journal.parent('top').notes.length, 1);
});

test('an hour of quiet with no tool running; a running tool, background work and a sleep are not quiet', async (t) => {
  const h = await watched(t);
  const item = { type: 'mcpToolCall', id: 'long', server: 's', tool: 'wait', arguments: {} };
  h.live('codex', { method: 'item/started', params: { threadId: h.id, item } });
  h.pass(2 * QUIET_MS);
  assert.equal(h.stall(), undefined, 'a long tool is not quiet');
  h.live('codex', { method: 'item/completed', params: { threadId: h.id, item: { ...item, status: 'completed', result: 'x' } } });
  for (const background of [{ tasks: [{ status: 'running' }] }, { backgroundWork: { shells: 1, agents: 0 } }]) {
    h.states.set(h.id, { turn: 'running', ...background });
    h.pass(2 * QUIET_MS);
    assert.equal(h.stall(), undefined);
  }
  h.states.set(h.id, { turn: 'running', tasks: [{ status: 'completed' }] });
  h.pass(QUIET_MS - 3 * TICK_MS);
  assert.equal(h.stall(), undefined);
  // the computer sleeps for a night: one look's worth counts, not the night
  const real = h.clock.now;
  let slept = 0;
  const clock = { ...h.clock, now: () => real() + slept };
  const { installClock } = require('../electron/platform/ports/clock.cjs');
  installClock(clock);
  slept = 8 * QUIET_MS;
  h.pass(TICK_MS);
  assert.equal(h.stall(), undefined);
  h.pass(2 * TICK_MS);
  assert.equal(h.stall().kind, 'quiet');
  assert.match(h.wakes()[0], /no progress for an hour/);
  // it speaks: the stall is over
  h.live('codex', { method: 'item/agentMessage/delta', params: { threadId: h.id } });
  assert.equal(h.stall(), undefined);
});

test('a card waiting two hours is a stall, for approvals and questions, until it is answered', async (t) => {
  for (const cards of [{ approvals: [{ id: 1 }] }, { questions: [{ id: 'q', status: 'pending' }] }]) {
    const h = await watched(t);
    const waiting = 'approvals' in cards ? 'awaitingUser' : 'idle';
    h.states.set(h.id, { turn: waiting, ...cards });
    h.hook('onAwaitingUser', h.id);
    h.pass(CARD_MS - TICK_MS);
    assert.equal(h.stall(), undefined);
    h.pass(2 * TICK_MS);
    assert.equal(h.stall().kind, 'card');
    assert.match(h.wakes()[0], /waited 2 hours for the user/);
    assert.match(h.wakes()[0], /Only the user can answer it/);
    h.states.set(h.id, { turn: 'running', approvals: [], questions: [{ id: 'q', status: 'answered' }] });
    h.pass(TICK_MS);
    assert.equal(h.stall(), undefined);
    assert.ok(!h.log.some((l: any) => l[0] === 'stopChat'));
  }
});

test('a turn that ends, a crash and a new turn end its stall and its streaks', async (t) => {
  const h = await watched(t);
  for (const end of ['onFinished', 'onCrash']) {
    h.states.set(h.id, { turn: 'running' });
    h.repeat(end);
    assert.equal(h.stall().kind, 'loop');
    h.states.set(h.id, { turn: 'idle' });
    h.hook(end, end === 'onCrash' ? h.id : { chatId: h.id, inputToken: null, text: 'done', completed: true });
    assert.equal(h.stall(), undefined);
  }
  h.states.set(h.id, { turn: 'running' });
  h.repeat('same', 5);
  await h.controller.beforeDispatch({ chatId: h.id, kind: 'turn', item: {} });
  h.pass(3 * TICK_MS);
  h.command();
  assert.equal(h.stall(), undefined, 'a new turn counts from one');
  // a word steered into the turn is progress, not a new turn
  h.repeat();
  await h.controller.beforeDispatch({ chatId: h.id, kind: 'steer', item: {} });
  assert.equal(h.stall().kind, 'loop');
  await h.controller.beforeDispatch({ chatId: 'top', kind: 'turn', item: {} });
});

test('only linked sessions that still report are watched', async (t) => {
  const h = await watched(t);
  const watchedNot = () => {
    for (let i = 0; i < 6; i++) h.command('x', 'failed');
    h.hook('onAwaitingUser', h.id);
    assert.equal(h.stall(), undefined);
  };
  for (let i = 0; i < 6; i++) h.command('x', 'completed', 'top');
  assert.equal(h.stall('top'), undefined);
  h.records.get(h.id).meta.archived = 1;
  watchedNot();
  delete h.records.get(h.id).meta.archived;
  h.deleted.add(h.id);
  watchedNot();
  h.deleted.delete(h.id);
  h.stale.add(h.id);
  watchedNot();
  h.stale.clear();
  h.journal.change((d: any) => (d.children[h.id].detached = true));
  watchedNot();
});

test('archiving a stalled session, turning the flag off and deleting it take the stall and the unread note away', async (t) => {
  const h = await watched(t);
  h.states.set('top', { turn: 'running' });
  const stallIt = () => {
    h.states.set(h.id, { turn: 'running' });
    h.repeat();
  };
  stallIt();
  h.records.get(h.id).meta.archived = 1;
  h.pass(TICK_MS);
  assert.deepEqual([h.stall(), h.journal.parent('top').notes.length], [undefined, 0]);
  delete h.records.get(h.id).meta.archived;
  h.pass(NOTE_EVERY_MS);
  stallIt();
  assert.equal(h.journal.parent('top').notes.length, 1);
  h.flags.on = false;
  h.pass(TICK_MS);
  assert.deepEqual([h.stall(), h.journal.parent('top').notes.length], [undefined, 0]);
  assert.equal(h.clock.pending, 0, 'nothing is watched');
  // off, nothing is read at all
  stallIt();
  h.hook('onAwaitingUser', h.id);
  h.hook('onCrash', h.id);
  assert.equal(h.stall(), undefined);
  h.dog.look();
  h.flags.on = true;
  h.pass(NOTE_EVERY_MS);
  stallIt();
  assert.equal(h.journal.parent('top').notes.length, 1);
  h.journal.change((d: any) => delete d.children[h.id]);
  h.hook('onCrash', h.id);
  h.chatDeletion.onDeleted({ chatId: h.id });
  assert.equal(h.journal.parent('top').notes.length, 0);
  h.chatDeletion.onDeleted({ chatId: 'stranger' });
});

test('a stall found after a restart is cleared: its turn and cards went with the app', async (t) => {
  const first = await watched(t);
  first.states.set('top', { turn: 'running' });
  first.repeat();
  const saved = structuredClone(first.journal.data);
  const journal = new OrchestrationJournal({ file: '/nonexistent/orchestration.json', write: () => {} });
  journal.data = saved;
  const { orchestration } = await import('./support/orchestration-harness.ts');
  const { attachWatchdog } = require('../electron/session/orchestration/watchdog.cjs');
  const next = orchestration({ journal, deps: { watchdog: () => true } });
  attachWatchdog({ orchestrator: next.orch, controller: {} });
  assert.equal(journal.data.children[first.id].stall, undefined);
  assert.equal(journal.data.parents.top.notes.length, 0);
  assert.ok(journal.data.children[first.id].stallToldAt, 'the hourly limit holds across the restart');
});

test('a journal that cannot be written changes nothing and is tried again', async (t) => {
  let fail = false;
  const h = await watched(t, {
    write: () => {
      if (fail) throw new Error('disk full');
    },
  });
  h.repeat('same', 5);
  h.pass(3 * TICK_MS);
  fail = true;
  h.command();
  assert.equal(h.stall(), undefined);
  assert.equal(h.wakes().length, 0);
  fail = false;
  h.command();
  assert.equal(h.stall().kind, 'loop');
  assert.equal(h.wakes().length, 1);
});

test('a turn the watchdog did not see start is never quiet: a tool it can not know of may be running', async (t) => {
  const h = await watched(t);
  h.flags.on = false;
  h.hook('onAwaitingUser', h.id);
  h.pass(TICK_MS);
  const item = { type: 'mcpToolCall', id: 'long', server: 's', tool: 'wait', arguments: {} };
  h.live('codex', { method: 'item/started', params: { threadId: h.id, item } });
  h.flags.on = true;
  h.live('codex', { method: 'item/agentMessage/delta', params: { threadId: h.id } });
  h.pass(2 * QUIET_MS);
  assert.equal(h.stall(), undefined);
  // a sub-agent's turn starting says nothing of the chat's own
  h.live('codex', { method: 'turn/started', params: { threadId: `${h.id}/sub` } });
  h.pass(2 * QUIET_MS);
  assert.equal(h.stall(), undefined);
  // the chat's own next turn is seen from its start, as Codex or an ACP agent reports it
  for (const [family, event] of [
    ['codex', { method: 'turn/started', params: { threadId: h.id } }],
    ['acp', { kind: 'turnStart', key: h.id }],
  ] as const) {
    h.flags.on = false;
    h.pass(TICK_MS);
    h.flags.on = true;
    h.live(family, event);
    h.pass(QUIET_MS + 2 * TICK_MS);
    assert.equal(h.stall().kind, 'quiet', family);
  }
  // and a turn that follows one it saw end, however it started
  h.flags.on = false;
  h.pass(TICK_MS);
  h.flags.on = true;
  h.states.set(h.id, { turn: 'idle' });
  h.hook('onFinished', { chatId: h.id, inputToken: null, text: 'ok', completed: true });
  h.states.set(h.id, { turn: 'running' });
  h.live('codex', { method: 'item/agentMessage/delta', params: { threadId: h.id } });
  h.pass(QUIET_MS + 2 * TICK_MS);
  assert.equal(h.stall().kind, 'quiet');
});

test('identical calls are a loop only once they span more than ten minutes awake, so quick polling is not', async (t) => {
  const h = await watched(t);
  for (let i = 0; i < 20; i++) h.command();
  h.pass(30 * TICK_MS);
  assert.equal(h.stall(), undefined, 'a burst that ended is no loop');
  // a poll every two minutes: the sixth comes ten minutes after the first, not more
  h.command('new');
  for (let i = 0; i < 5; i++) {
    h.pass(2 * TICK_MS);
    h.command('new');
  }
  assert.equal(h.stall(), undefined);
  h.pass(TICK_MS);
  h.command('new');
  assert.equal(h.stall().kind, 'loop');
  // a night's sleep between two of them is not part of the span
  h.command('other');
  for (let i = 0; i < 5; i++) h.command('other');
  const real = h.clock.now;
  const { installClock } = require('../electron/platform/ports/clock.cjs');
  installClock({ ...h.clock, now: () => real() + 8 * QUIET_MS });
  h.pass(TICK_MS);
  h.command('other');
  assert.equal(h.stall(), undefined);
});

test('a stall says whether its session still holds a running slot', async (t) => {
  const h = await watched(t);
  h.states.set(h.id, { turn: 'awaitingUser', approvals: [{ id: 1 }] });
  h.hook('onAwaitingUser', h.id);
  h.pass(CARD_MS + TICK_MS);
  assert.equal(orchestrationView(h.journal.data).children[h.id].stall.slot, true);
  const g = await watched(t);
  g.states.set(g.id, { turn: 'running', questions: [{ id: 'q', status: 'pending' }] });
  g.hook('onAwaitingUser', g.id);
  g.pass(CARD_MS + TICK_MS);
  assert.equal(g.stall().slot, true);
  // the turn ends and the question stays: the session still waits for the user, and holds nothing
  g.states.set(g.id, { turn: 'idle', questions: [{ id: 'q', status: 'pending' }] });
  g.pass(TICK_MS);
  assert.deepEqual([g.stall().kind, g.stall().slot], ['card', false]);
});

test('time with nothing watched is no part of the span of what repeats after it', async (t) => {
  const h = await watched(t);
  h.states.set(h.id, { turn: 'idle' });
  h.pass(TICK_MS);
  assert.equal(h.clock.pending, 0, 'nothing is watched');
  h.clock.advance(QUIET_MS);
  h.states.set(h.id, { turn: 'running' });
  for (let i = 0; i < 6; i++) h.command();
  assert.equal(h.stall(), undefined);
  h.pass(11 * TICK_MS);
  h.command();
  assert.equal(h.stall().kind, 'loop');
});
