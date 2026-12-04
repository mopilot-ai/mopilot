// The limit on how many of one chat's linked sessions run at once (flag sessions.runningCap): who occupies a slot, who is next in line (oldest first), and the retry that starts a waiting one once a slot is free.
const { clock } = require('../../platform/ports/clock.cjs');
const { sendingChild } = require('./childDelivery.cjs');
const { promoteReady } = require('../queueJournal.cjs');

/** Linked sessions of one chat that run at once. */
const RUNNING_CAP = 4;
/** How often the line is looked at again while something waits in it: a detach or a refused send frees a slot silently. */
const RECHECK_MS = 30_000;

/** The limit now, or null while there is none. @param {any} orch the Orchestrator @returns {number | null} */
const limitOf = (orch) => orch.o.runningCap?.() || null;

const turnOn = (turn) => turn === 'running' || turn === 'awaitingUser';

/** Whether a chat can't be sent anything yet: a turn, a send on its way, or messages in its own queue. */
function busy(orch, chatId) {
  const s = orch.o.controller.state.get(chatId);
  return turnOn(s.turn) || sendingChild(orch, chatId) || s.queue.length > 0;
}

/** Chats whose turn just ended with a message the controller is about to drain. @type {WeakMap<object, Set<string>>} */
const draining = new WeakMap();

/**
 * A linked session's turn ended, and not by a Stop: when its queue's next message can go (as the controller reads it: not
 * paused, and waiting on nothing once a ready row has passed those held for review), the controller drains it right after
 * the finished hooks, so the session keeps its slot until what they deferred runs.
 */
function keepWhileDraining(orch, chatId) {
  if (!orch.journal.child(chatId)) return;
  const s = orch.o.controller.state.get(chatId);
  const head = (promoteReady(s.queue) ?? s.queue)[0];
  if (!head || head.waitingFor || s.queuePaused) return;
  const set = draining.get(orch) ?? new Set();
  draining.set(orch, set.add(chatId));
  orch.o.defer(() => set.delete(chatId));
}

/**
 * Whether a linked session holds a slot: a turn running or waiting on the user mid-turn (it goes on as soon as it is
 * answered), a send on its way, a queue being drained at a turn's end or after a compaction, or an item released to it
 * and not yet dispatched. Any other queue only keeps what was left there (a Stop, a restart's review, a refused send),
 * which runs when someone sends it: neither it nor what main holds behind it takes a slot.
 */
function occupies(orch, chatId) {
  const s = orch.o.controller.state.get(chatId);
  if (turnOn(s.turn) || sendingChild(orch, chatId) || draining.get(orch)?.has(chatId)) return true;
  if (s.queue.length) return s.queue[0].waitingFor === 'compaction';
  return orch.journal.data.queue.some((e) => e.chatId === chatId && !inLine(e));
}

/** Whether a queued item must still get a slot to leave: held for one, or put back in line from behind a stuck queue. */
const inLine = (e) => !!(e.cap || e.parked);

/**
 * An item main holds behind a queue that won't run by itself loses the slot it was let in with: once that queue clears,
 * it takes one in turn.
 */
function parkStuck(orch) {
  if (limitOf(orch) === null) return;
  const stuck = new Set(
    orch.journal.data.queue
      .filter((e) => {
        const child = orch.journal.child(e.chatId);
        if (inLine(e) || !limited(child) || occupies(orch, e.chatId)) return false;
        return orch.o.controller.state.get(e.chatId).queue.length > 0;
      })
      .map((e) => e.id),
  );
  if (!stuck.size) return;
  orch.safely('put a stuck message back in line for a slot', () =>
    orch.journal.change((d) => {
      for (const e of d.queue) if (stuck.has(e.id)) e.parked = true;
    }),
  );
}

/** Whether a linked session is gone from the family: archived, or deleted (which the journal may not have recorded yet). */
const gone = (orch, id) => orch.archived(id) || orch.o.chats.isDeleted(id);

/** Whether the limit counts against what is sent to `child`: not a detached session, nor one the user started themselves. */
const limited = (child) => !!child && !child.detached && !child.byUser;

/** How many slots `parentId`'s sessions hold. */
const held = (orch, parentId) => orch.journal.childrenOf(parentId).filter((id) => !gone(orch, id) && occupies(orch, id)).length;

/** The sessions of `parentId` with a follow-up waiting for a slot, each from its oldest such item. */
function queuedClaims(orch, parentId) {
  const claims = new Map();
  for (const e of orch.journal.data.queue) {
    const child = inLine(e) ? orch.journal.child(e.chatId) : null;
    if (!limited(child) || child.parentId !== parentId || claims.has(e.chatId)) continue;
    if (!gone(orch, e.chatId) && !busy(orch, e.chatId)) claims.set(e.chatId, e.at);
  }
  return claims;
}

/** The unstarted sessions of `parentId` that wait for a slot. */
const cappedDependants = (orch, parentId) =>
  Object.entries(orch.journal.data.dependants)
    .filter(([id, d]) => d.cap && !d.byUser && d.parentId === parentId && !gone(orch, id))
    .map(([id, d]) => ({ id, at: d.at }));

/**
 * Which of the sessions in line for `parentId` get one of its free slots now, oldest first: `ready` (unstarted ones
 * that nothing else holds) and those with a follow-up waiting.
 * @param {any} orch @param {string} parentId @param {{ id: string, at: number }[]} ready
 * @returns {Set<string>}
 */
function allot(orch, parentId, ready) {
  const claims = queuedClaims(orch, parentId);
  for (const r of ready) claims.set(r.id, r.at);
  const line = [...claims].sort(([, a], [, b]) => a - b).map(([id]) => id);
  const limit = limitOf(orch);
  return new Set(limit === null ? line : line.slice(0, Math.max(0, limit - held(orch, parentId))));
}

/**
 * The limit that holds something new for `chatId`, a session of `parentId`, or null when it may go now: it holds a slot
 * already, or one is free with nobody ahead in line.
 * @returns {number | null}
 */
function slotHold(orch, parentId, chatId) {
  const limit = limitOf(orch);
  if (limit === null || occupies(orch, chatId)) return null;
  const ahead = new Set([...queuedClaims(orch, parentId).keys(), ...cappedDependants(orch, parentId).map((d) => d.id)]);
  ahead.delete(chatId);
  return held(orch, parentId) + ahead.size < limit ? null : limit;
}

/**
 * The limit that holds a message to a linked session: only a family message (a follow-up), and never one to a session
 * the user started. A brief was held, or let through, where its session was made (spawn.cjs, dependants.cjs).
 */
function followUpHold(orch, chatId, item) {
  const child = orch.journal.child(chatId);
  if (!limited(child) || orch.journal.data.deliveries[item.id]?.kind !== 'message') return null;
  return slotHold(orch, child.parentId, chatId);
}

/** Whether a queued item may leave the queue as far as the limit goes. */
function mayLeave(orch, entry) {
  const child = orch.journal.child(entry.chatId);
  if (!inLine(entry) || !limited(child) || occupies(orch, entry.chatId)) return true;
  return allot(orch, child.parentId, cappedDependants(orch, child.parentId)).has(entry.chatId);
}

/** A queued item waits for no slot any more. */
function leaveLine(e) {
  delete e.cap;
  delete e.parked;
}

/** The user's "Start now" on a session whose follow-up waits for a slot: its items wait for none. Whether any did. */
function liftQueued(orch, chatId) {
  if (!orch.journal.data.queue.some((e) => e.chatId === chatId && e.cap)) return false;
  orch.journal.change((d) => {
    for (const e of d.queue) if (e.chatId === chatId) leaveLine(e);
  });
  return true;
}

/** One pending look per Orchestrator. @type {WeakMap<object, unknown>} */
const armed = new WeakMap();

/** While something waits for a slot, looks at the line again after a while. @param {any} orch */
function watchSlots(orch) {
  const { queue, dependants } = orch.journal.data;
  if (armed.has(orch) || !(queue.some(inLine) || Object.values(dependants).some((d) => d.cap))) return;
  const timer = clock.setTimeout(() => {
    armed.delete(orch);
    orch.safely('start the sessions that wait for a free slot', () => orch.pump());
  }, RECHECK_MS);
  timer?.unref?.();
  armed.set(orch, timer);
}

/** Why a session waits, as its parent's agent is told. */
const slotWords = (limit) => `${limit} of the sessions this chat started can run at once, and those slots are taken`;

module.exports = {
  allot,
  slotHold,
  followUpHold,
  mayLeave,
  liftQueued,
  leaveLine,
  inLine,
  parkStuck,
  keepWhileDraining,
  watchSlots,
  occupies,
  limitOf,
  slotWords,
  RUNNING_CAP,
  RECHECK_MS,
};
