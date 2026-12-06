// electron/session/orchestration/runningCap.cjs (flag sessions.runningCap): at most so many linked sessions of one chat run at once; the rest wait their turn with the reason on their card and start oldest first, and one the user starts waits for nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { cappedOrchestration as capped } from './support/orchestration-capped.ts';
import { tick } from './support/async-scenarios.ts';
import './support/dom.ts';
import { waitingCaption } from '../src/lib/sideSessions.ts';

const require = createRequire(import.meta.url);
const { settleDependants, startNow } = require('../electron/session/orchestration/dependants.cjs');
const { RECHECK_MS, RUNNING_CAP, slotWords, occupies } = require('../electron/session/orchestration/runningCap.cjs');

test('the app limits four running sessions per chat', () => assert.equal(RUNNING_CAP, 4));

test('a session over the limit waits, says why, and starts oldest first as slots free up', async (t) => {
  const h = capped(t);
  const a = await h.start('A');
  const b = await h.start('B');
  const c = await h.start('C');
  const d = await h.start('D');
  assert.deepEqual([a.status, b.status, c.status, d.status], ['started', 'started', 'waiting', 'waiting']);
  assert.equal(c.waits_for_slot, slotWords(2));
  assert.match(c.next, /in turn, when one ends/);
  assert.equal(h.sentTo(c.chat_id).length, 0);
  assert.deepEqual(h.view().waiting[c.chat_id], { after: [], held: null, cap: { running: 2 } });
  assert.equal(waitingCaption(h.view(), c.chat_id), 'Waits: 2 running');
  const listed = h.orch.list('top').sessions.find((s: any) => s.id === c.chat_id);
  assert.deepEqual([listed.state, listed.waits_for_slot], ['waiting', slotWords(2)]);
  await assert.rejects(h.orch.message('top', { to: 'c', message: 'hi' }), (e: any) => e.code === 'session_waiting');

  await h.finish(a.chat_id);
  assert.equal(h.sentTo(c.chat_id).length, 1, 'the oldest one waiting');
  assert.equal(h.sentTo(d.chat_id).length, 0);
  assert.equal(h.journal.data.dependants[d.chat_id].cap, 2);
  await h.finish(b.chat_id);
  assert.equal(h.sentTo(d.chat_id).length, 1);
  assert.deepEqual(h.journal.data.dependants, {});
});

test('one pass allots the free slots one by one, counting what it released and what is on its way', async (t) => {
  const h = capped(t, 1);
  const a = await h.start('A');
  const b = await h.start('B');
  const c = await h.start('C');
  h.idle(a.chat_id);
  h.journal.change((d: any) => (d.children[a.chat_id].lastReport = { how: 'finished', report: null, at: 1 }));
  h.state.limit = 2;
  h.orch.pump();
  await tick();
  assert.equal(h.sentTo(b.chat_id).length, 1);
  assert.equal(h.sentTo(c.chat_id).length, 1);
  assert.deepEqual(h.journal.data.queue, []);
});

test('a session waiting on the user keeps its slot; an archived, detached or paused one holds none', async (t) => {
  const h = capped(t, 1);
  const a = await h.start('A');
  h.states.set(a.chat_id, { turn: 'awaitingUser', approvals: [{ id: 1 }] });
  const b = await h.start('B');
  assert.equal(b.status, 'waiting');
  // messages its chat is about to run count; ones the user paused, or left by a crash, do not
  h.states.set(a.chat_id, { turn: 'idle', queue: [{ id: 'q' }] });
  assert.equal(occupies(h.orch, a.chat_id), false, 'a refused brief stays queued and holds nothing');
  h.journal.change((d: any) => (d.children[a.chat_id].lastReport = { how: 'finished', report: null, at: 1 }));
  assert.equal(occupies(h.orch, a.chat_id), false, 'nor one left behind a finished turn, once that has passed');
  h.states.set(a.chat_id, { turn: 'idle', queue: [{ id: 'q' }], queuePaused: true });
  assert.equal(occupies(h.orch, a.chat_id), false);
  h.states.set(a.chat_id, { turn: 'crashed', queue: [{ id: 'q' }] });
  assert.equal(occupies(h.orch, a.chat_id), false);
  // an archived one frees its slot
  h.states.set(a.chat_id, { turn: 'running' });
  h.records.get(a.chat_id).meta.archived = 1;
  h.orch.pump();
  await tick();
  assert.equal(h.sentTo(b.chat_id).length, 1);
});

test('the retry timer starts the next one when a slot frees and nothing else looks', async (t) => {
  const h = capped(t, 1);
  const a = await h.start('A');
  const b = await h.start('B');
  h.orch.detach(a.chat_id);
  assert.equal(h.sentTo(b.chat_id).length, 0);
  h.clock.advance(RECHECK_MS);
  await tick();
  assert.equal(h.sentTo(b.chat_id).length, 1);
  assert.equal(h.clock.pending, 0, 'nothing left to watch');
});

test('a waiting session that is detached waits for no slot', async (t) => {
  const h = capped(t, 1);
  await h.start('A');
  const b = await h.start('B');
  h.orch.detach(b.chat_id);
  settleDependants(h.orch);
  await tick();
  assert.equal(h.sentTo(b.chat_id).length, 1);
});

test('Start now and a hand-off wait for no slot; with the limit turned off the line empties', async (t) => {
  const h = capped(t, 1);
  await h.start('A');
  const b = await h.start('B');
  const c = await h.start('C');
  startNow(h.orch, b.chat_id);
  await tick();
  assert.equal(h.sentTo(b.chat_id).length, 1);
  assert.equal(h.sentTo(c.chat_id).length, 0);
  assert.throws(() => startNow(h.orch, b.chat_id), /isn’t waiting for usage or a free slot/);
  const handed = await h.orch.handOff('top', { title: 'Rest', remaining_plan: 'Finish the remaining steps of the task.' });
  assert.equal(handed.status, 'started');
  h.state.limit = null;
  h.clock.advance(RECHECK_MS);
  await tick();
  assert.equal(h.sentTo(c.chat_id).length, 1);
});

test('a session that also waits for others, or for usage, takes a slot only once those are over', async (t) => {
  const h = capped(t, 1);
  const a = await h.start('A');
  const after = await h.start('After', { after: ['a'] });
  assert.deepEqual([after.status, after.waits_for_slot], ['waiting', undefined]);
  assert.equal(h.journal.data.dependants[after.chat_id].cap, undefined);
  const b = await h.start('B');
  // its harness runs low while it waits for a slot: usage is what it says then, and the slot again after
  h.state.usage = { limited: false, payPerUse: null, fraction: 0.04, units: 0.04 };
  settleDependants(h.orch);
  assert.deepEqual([h.journal.data.dependants[b.chat_id].cap, h.journal.data.dependants[b.chat_id].usage.left], [undefined, 4]);
  h.state.usage = null;
  settleDependants(h.orch);
  assert.deepEqual([h.journal.data.dependants[b.chat_id].cap, h.journal.data.dependants[b.chat_id].usage], [1, undefined]);
  // A fails: what waits for it is held, and says so instead of a slot; B takes the slot
  h.idle(a.chat_id);
  h.orch.finished({ chatId: a.chat_id, inputToken: null, text: null, completed: false });
  await tick();
  assert.equal(h.sentTo(b.chat_id).length, 1);
  assert.equal(h.journal.data.dependants[after.chat_id].held.how, 'failed');
});

test('a slot wait ends with the predecessor going back to work, and starts again after it', async (t) => {
  const h = capped(t, 1);
  const a = await h.start('A');
  await h.finish(a.chat_id);
  const b = await h.start('B');
  const c = await h.start('C', { after: ['a'] });
  assert.equal(c.status, 'waiting');
  settleDependants(h.orch);
  assert.equal(h.journal.data.dependants[c.chat_id].cap, 1);
  h.states.set(a.chat_id, { turn: 'running' });
  settleDependants(h.orch);
  assert.equal(h.journal.data.dependants[c.chat_id].cap, undefined);
  // held for a failure while waiting for a slot
  h.idle(a.chat_id);
  settleDependants(h.orch);
  assert.equal(h.journal.data.dependants[c.chat_id].cap, 1);
  h.journal.change((d: any) => (d.children[a.chat_id].lastReport.how = 'failed'));
  settleDependants(h.orch);
  assert.deepEqual([h.journal.data.dependants[c.chat_id].cap, h.journal.data.dependants[c.chat_id].held.how], [undefined, 'failed']);
  // and back from held to waiting for the slot
  h.journal.change((d: any) => (d.children[a.chat_id].lastReport.how = 'finished'));
  settleDependants(h.orch);
  assert.deepEqual([h.journal.data.dependants[c.chat_id].cap, h.journal.data.dependants[c.chat_id].held], [1, null]);
  assert.ok(b.chat_id);
});

test('a follow-up to an idle session waits its turn for a slot, and Start now sends it', async (t) => {
  const h = capped(t, 1);
  const a = await h.start('A');
  await h.finish(a.chat_id);
  const b = await h.start('B');
  const sent = await h.orch.message('top', { to: 'a', message: 'more' });
  assert.deepEqual([sent.status, sent.queue_position, sent.waits_for_slot], ['queued', 1, slotWords(1)]);
  const second = await h.orch.message('top', { to: 'a', message: 'and more' });
  assert.equal(second.waits_for_slot, slotWords(1));
  assert.deepEqual(h.view().waiting[a.chat_id], { after: [], held: null, cap: { running: 1 } });
  assert.equal(h.orch.list('top').sessions.find((s: any) => s.id === a.chat_id).waits_for_slot, slotWords(1));
  // a new session goes behind it in line
  const c = await h.start('C');
  assert.equal(c.status, 'waiting');
  await h.finish(b.chat_id);
  assert.equal(h.sentTo(a.chat_id).length, 2, 'the older follow-up goes first');
  assert.equal(h.sentTo(c.chat_id).length, 0);
  assert.deepEqual(
    h.journal.data.queue.map((e: any) => e.cap),
    [undefined],
    'what is left of it keeps the slot',
  );
  await h.finish(a.chat_id);
  assert.equal(h.sentTo(a.chat_id).length, 3);
  assert.equal(h.sentTo(c.chat_id).length, 0);
  await h.finish(a.chat_id);
  assert.equal(h.sentTo(c.chat_id).length, 1);

  // with C running, the user starts a waiting follow-up by hand
  await h.orch.message('top', { to: 'a', message: 'now' });
  assert.equal(h.sentTo(a.chat_id).length, 3);
  startNow(h.orch, a.chat_id);
  await tick();
  assert.equal(h.sentTo(a.chat_id).length, 4);
});

test('a waiting follow-up holds up no other session, and goes when the limit is off', async (t) => {
  const h = capped(t, 1);
  const a = await h.start('A');
  await h.finish(a.chat_id);
  const b = await h.start('B');
  await h.orch.message('top', { to: 'a', message: 'later' });
  // a message into the running one still steers in
  (h.controller as any).familyWait = () => null;
  (h.orch.o as any).deliverFamily = (h.controller as any).deliverFamily;
  const steered = await h.orch.message('top', { to: 'b', message: 'steer' });
  assert.equal(steered.status, 'delivered');
  h.state.limit = null;
  h.clock.advance(RECHECK_MS);
  await tick();
  assert.equal(h.sentTo(a.chat_id).length, 2);
  assert.ok(b.chat_id);
});

test('a detached session and a message that is no follow-up are never held', async (t) => {
  const h = capped(t, 1);
  const a = await h.start('A');
  await h.finish(a.chat_id);
  await h.start('B');
  await h.orch.deliver(a.chat_id, { id: 'other', sideSession: { id: 'other' }, text: 'x', attachments: [], opts: { human: false } });
  assert.equal(h.sentTo(a.chat_id).length, 2);
  h.idle(a.chat_id);
  await h.orch.message('top', { to: 'a', message: 'queued' });
  h.journal.change((d: any) => (d.children[a.chat_id].detached = true));
  h.orch.pump();
  await tick();
  assert.equal(h.sentTo(a.chat_id).length, 3);
  await h.orch.deliver(a.chat_id, { id: 'direct', sideSession: { id: 'direct' }, text: 'y', attachments: [], opts: { human: false } });
});

test('a follow-up waiting for a slot does not keep the parent from hearing of sessions that wait on the user', async (t) => {
  const h = capped(t, 1);
  const a = await h.start('A');
  await h.finish(a.chat_id);
  const b = await h.start('B');
  await h.orch.message('top', { to: 'a', message: 'later' });
  h.states.set(b.chat_id, { turn: 'awaitingUser', approvals: [{ id: 1 }] });
  h.states.set('top', { turn: 'idle' });
  h.log.length = 0;
  h.journal.change((d: any) => d.parents.top.notes.forEach((n: any) => (n.wakes = true)));
  assert.equal(h.orch.maybeWake('top'), true);
  assert.match(h.log.find((l: any) => l[1] === 'top')[2].text, /b is waiting for the user/);
});
