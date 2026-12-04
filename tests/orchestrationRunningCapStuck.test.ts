// The running limit (runningCap.cjs) beside queues that don't run by themselves: what a Stop, a restart or a refused send leaves in a session's queue holds no slot, a follow-up stuck behind it takes one when it can go, and archiving never drops what waits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { tick } from './support/async-scenarios.ts';
import { SESSION_BACKGROUND } from './support/orchestration-harness.ts';
import './support/dom.ts';
import { waitingCaption } from '../src/lib/sideSessions.ts';
import { cappedOrchestration as capped } from './support/orchestration-capped.ts';

const require = createRequire(import.meta.url);
const { occupies, RECHECK_MS, slotWords } = require('../electron/session/orchestration/runningCap.cjs');
const { startNow } = require('../electron/session/orchestration/dependants.cjs');
const { attention } = require('../electron/session/orchestration/lifecycle.cjs');
const { AutoArchive, DAY_MS } = require('../electron/session/autoArchive.cjs');

test('a follow-up behind a queue a Stop left holds no slot, and takes one in turn once the queue clears', async (t) => {
  const h = capped(t, 1);
  const a = await h.start('A');
  await h.finish(a.chat_id);
  // the user queued a message in A and pressed Stop: it stays queued and nothing sends it
  h.journal.change((d: any) => (d.children[a.chat_id].lastReport = { how: 'stopped', report: null, at: 1 }));
  h.states.set(a.chat_id, { turn: 'idle', queue: [{ id: 'u' }] });
  const sent = await h.orch.message('top', { to: 'a', message: 'more' });
  assert.equal(sent.status, 'queued');
  assert.equal(occupies(h.orch, a.chat_id), false);
  const b = await h.start('B');
  assert.equal(b.status, 'started', 'the slot is free');
  // the user removes their row while B runs: A's follow-up waits for the slot, not past it
  h.idle(a.chat_id);
  h.orch.pump();
  await tick();
  assert.equal(h.sentTo(a.chat_id).length, 1);
  assert.equal(h.orch.maybeWake('top'), false);
  await h.finish(b.chat_id);
  h.clock.advance(RECHECK_MS);
  await tick();
  assert.equal(h.sentTo(a.chat_id).length, 2);
  assert.deepEqual(h.journal.data.queue, []);
});

test('a parked follow-up neither blocks the parent that hears of sessions waiting on the user nor a Start now', async (t) => {
  const h = capped(t, 1);
  const a = await h.start('A');
  await h.finish(a.chat_id);
  h.states.set(a.chat_id, { turn: 'idle', queue: [{ id: 'u' }] });
  await h.orch.message('top', { to: 'a', message: 'more' });
  const b = await h.start('B');
  h.states.set(b.chat_id, { turn: 'awaitingUser', approvals: [{ id: 1 }] });
  h.idle(a.chat_id);
  h.states.set('top', { turn: 'idle' });
  h.log.length = 0;
  h.journal.change((d: any) => d.parents.top.notes.forEach((n: any) => (n.wakes = true)));
  assert.equal(h.orch.maybeWake('top'), true);
});

test('rows held for review after a restart, a lost recording or a failed compaction hold no slot', async (t) => {
  const h = capped(t, 1);
  const a = await h.start('A');
  await h.finish(a.chat_id);
  for (const waitingFor of ['restartRecovery', 'audioRecovery', 'compactionRetry', 'voiceConversation']) {
    h.states.set(a.chat_id, { turn: 'idle', queue: [{ id: 'u', waitingFor }] });
    assert.equal(occupies(h.orch, a.chat_id), false, waitingFor);
  }
  // a row that waits for a compaction under way goes by itself when it is done
  h.states.set(a.chat_id, { turn: 'idle', queue: [{ id: 'u', waitingFor: 'compaction' }] });
  assert.equal(occupies(h.orch, a.chat_id), true);
  h.states.set(a.chat_id, { turn: 'idle', queue: [{ id: 'u', waitingFor: 'restartRecovery' }] });
  assert.equal((await h.start('B')).status, 'started');
});

test('a refused send left in the queue of a finished session holds no slot', async (t) => {
  const h = capped(t, 1);
  const a = await h.start('A');
  await h.finish(a.chat_id);
  h.states.set(a.chat_id, { turn: 'idle', queue: [{ id: 'refused' }] });
  assert.equal(occupies(h.orch, a.chat_id), false);
  assert.equal((await h.start('B')).status, 'started');
});

test('a turn that ends with a message ready in the queue keeps its slot while the chat drains it', async (t) => {
  const h = capped(t, 1);
  const a = await h.start('A');
  const b = await h.start('B');
  assert.equal(b.waits_for_slot, slotWords(1));
  const end = (queue: any[], stopped = false) => {
    h.states.set(a.chat_id, { turn: 'running' });
    if (stopped) h.orch.stopped(a.chat_id);
    h.states.set(a.chat_id, { turn: 'idle', queue });
    // as the controller does: the finished hook runs, then the queue drains, then what was deferred
    h.orch.finished({ chatId: a.chat_id, inputToken: null, text: 'ok', completed: !stopped });
  };
  end([{ id: 'next' }]);
  assert.equal(h.sentTo(b.chat_id).length, 0);
  h.states.set(a.chat_id, { turn: 'running' });
  h.flush();
  await tick();
  assert.equal(h.sentTo(b.chat_id).length, 0);
  // after a Stop nothing drains: the slot is free at once
  end([{ id: 'next' }], true);
  h.flush();
  await tick();
  assert.equal(h.sentTo(b.chat_id).length, 1);
});

test('a follow-up waiting for a slot keeps its session through a quiet family archive', async (t) => {
  const h = capped(t, 1);
  const a = await h.start('A');
  await h.finish(a.chat_id);
  await h.start('B');
  assert.equal(attention(h.orch, a.chat_id), false);
  await h.orch.message('top', { to: 'a', message: 'later' });
  assert.equal(attention(h.orch, a.chat_id), true);
});

test('the inactive-chat sweep leaves a chat, or its parent, with something waiting for it in main', () => {
  const waiting = new Set<string>();
  const sweep = new AutoArchive({
    chats: { isDeleted: () => false, newer: new Set(), unreadable: new Set(), records: new Map() },
    state: { goalStatus: () => null, has: () => false },
    busy: () => false,
    children: (id: string) => (id === 'parent' ? ['kid'] : []),
    queued: (id: string) => waiting.has(id),
    days: () => 7,
  });
  const seen = new Map([
    ['codex:parent', 0],
    ['codex:kid', 0],
  ]);
  const inactive = (id: string) => sweep.inactive(id, seen, new Set(), new Map(), DAY_MS);
  sweep.lastActive = () => 0;
  assert.equal(inactive('kid'), true);
  waiting.add('kid');
  assert.deepEqual([inactive('kid'), inactive('parent')], [false, false]);
});

test('a follow-up to a session the user started is never held', async (t) => {
  const h = capped(t, 1);
  const offered = await h.orch.start('top', {
    initiation: 'own_initiative',
    title: 'Mine',
    prompt: 'do mine',
    background: SESSION_BACKGROUND,
  });
  await h.start('A');
  const mine = await h.orch.act(offered.task_id, 'start');
  assert.equal(mine.status, 'started');
  await h.finish(mine.chat_id);
  const sent = await h.orch.message('top', { to: 'mine', message: 'more' });
  assert.deepEqual([sent.status, sent.waits_for_slot], ['delivered', undefined]);
  // and one the user sent on with Start now
  const b = await h.start('B');
  assert.equal(b.status, 'waiting');
  startNow(h.orch, b.chat_id);
  await tick();
  await h.finish(b.chat_id);
  assert.equal((await h.orch.message('top', { to: 'b', message: 'more' })).status, 'delivered');
  // what an earlier build held for such a session leaves at once and claims nobody's turn
  await h.finish(b.chat_id);
  h.journal.change((d: any) => d.queue.push({ id: 'old', chatId: b.chat_id, item: { id: 'old', text: 'old' }, at: 1, cap: 1 }));
  h.orch.pump();
  await tick();
  assert.deepEqual(h.journal.data.queue, []);
});

test('a session deleted while it runs gives its slot to what waits, at once', async (t) => {
  const h = capped(t, 1);
  const a = await h.start('A');
  await h.finish(a.chat_id);
  const b = await h.start('B');
  await h.orch.message('top', { to: 'a', message: 'later' });
  h.deleted.add(b.chat_id);
  h.orch.chatDeleted(b.chat_id);
  h.flush();
  await tick();
  assert.equal(h.sentTo(a.chat_id).length, 2);
});

test('a deleted session the journal could not forget yet holds no slot', async (t) => {
  let fail = false;
  const h = capped(t, 1, {
    write: () => {
      if (!fail) return;
      fail = false;
      throw new Error('disk full');
    },
  });
  const a = await h.start('A');
  const b = await h.start('B');
  h.deleted.add(a.chat_id);
  fail = true;
  h.orch.chatDeleted(a.chat_id);
  h.orch.deleted.clear();
  h.flush();
  await tick();
  assert.equal(h.sentTo(b.chat_id).length, 1);
});

test('a detached session gives its slot up at once', async (t) => {
  const h = capped(t, 1);
  const a = await h.start('A');
  const b = await h.start('B');
  h.orch.detach(a.chat_id);
  h.flush();
  await tick();
  assert.equal(h.sentTo(b.chat_id).length, 1);
});

test('a card waiting behind a stalled session names it', async (t) => {
  const h = capped(t, 1);
  const a = await h.start('Audit the API');
  const b = await h.start('B');
  assert.equal(waitingCaption(h.view(), b.chat_id), 'Waits: 1 running');
  const stalled = (slot: boolean, detached = false) =>
    h.journal.change((d: any) => Object.assign(d.children[a.chat_id], { detached, stall: { kind: 'loop', key: 'k', at: 1, slot } }));
  stalled(true);
  assert.equal(waitingCaption(h.view(), b.chat_id), 'Waits for Audit the API (stalled)');
  // one that holds no slot, or is no longer this chat's, is not what it waits for
  stalled(false);
  assert.equal(waitingCaption(h.view(), b.chat_id), 'Waits: 1 running');
  stalled(true, true);
  assert.equal(waitingCaption(h.view(), b.chat_id), 'Waits: 1 running');
});
