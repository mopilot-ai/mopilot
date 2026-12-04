// The watchdog over linked sessions (flag sessions.watchdog), on every harness and with no window open: it notices one that may have stalled, shows it on the session's card and tells the chat it reports to. It never stops, retries or answers anything.
const { clock } = require('../../platform/ports/clock.cjs');
const { addHook, addGuard } = require('../hookChain.cjs');
const { stallText } = require('../../../shared/sideSessions.mjs');
const { addNote } = require('./journal.cjs');
const { liveParentOf, nameOf } = require('./family.cjs');
const { ToolEvents } = require('./watchdogEvents.cjs');
const { wakeForStall } = require('./wake.cjs');

/** How often the watched sessions are looked at, and the most one look adds to a wait: time the computer slept is not counted. */
const TICK_MS = 60_000;
/** Awake time with no progress and no tool running before a session is quiet for too long. */
const QUIET_MS = 60 * 60_000;
/** Awake time a permission or question card may wait for the user. */
const CARD_MS = 2 * 60 * 60_000;
/** A parent is told of one session at most this often. */
const NOTE_EVERY_MS = 60 * 60_000;
/** The same call with the same result this many times in a row is a loop, */
const REPEATS = 6;
/** once those in a row also span more than this much awake time: a poll that is waiting for something is not one yet. */
const LOOP_MS = 10 * 60_000;
/** This many tool failures in a row. */
const FAILURES = 5;

const turnOn = (turn) => turn === 'running' || turn === 'awaitingUser';

/** The cards of a chat waiting for the user: approvals, and an ACP agent's own questions. */
const cardsOf = (s) => [
  ...s.approvals.map((a) => `approval:${a.id}`),
  ...(s.questions ?? []).filter((q) => q.status === 'pending').map((q) => `question:${q.id}`),
];

/** Whether work the chat started goes on beside its turn: a background task, command or sub-agent is not quiet. */
const inBackground = (s) =>
  !!s.tasks?.some((t) => t.status === 'running') || (s.backgroundWork?.shells ?? 0) + (s.backgroundWork?.agents ?? 0) > 0;

/** Take the notes about `childId` having stalled that no parent has read yet out of the draft `d`. */
function dropNotes(d, childId) {
  for (const p of Object.values(d.parents)) p.notes = p.notes.filter((n) => n.stall !== childId);
}

/** The chats with a note of a stalled session still waiting. */
const waitingParents = (data) => Object.keys(data.parents).filter((id) => data.parents[id].notes.some((n) => n.stall));

/** Whether the journal holds a note about `childId` having stalled. */
const noted = (data, childId) => Object.values(data.parents).some((p) => p.notes.some((n) => n.stall === childId));

class Watchdog {
  /** @param {any} orch the Orchestrator @param {any} controller the ChatController */
  constructor(orch, controller) {
    this.orch = orch;
    /** @type {Map<string, any>} watched chat -> what has been seen of it since it was last idle */
    this.records = new Map();
    this.tools = new ToolEvents({ controller, wanted: (chatId) => this.watches(chatId) });
    this.timer = null;
    this.lookedAt = 0;
    /** awake time counted by the looks so far */
    this.awake = 0;
    this.episodes = 0;
    /** chats whose running or next turn is seen from its start, so every tool call open in it is known */
    this.seenFromStart = new Set();
  }

  enabled() {
    const on = !this.orch.unavailable && this.orch.o.watchdog?.() === true;
    // what starts while it is off goes unseen
    if (!on) this.seenFromStart.clear();
    return on;
  }

  /** Whether `chatId` is watched: a linked session that still reports to a chat. */
  watches(chatId) {
    if (!this.enabled()) return false;
    const child = this.orch.journal.child(chatId);
    return !!child && !child.detached && !this.orch.archived(chatId) && !this.orch.o.chats.isDeleted(chatId);
  }

  /** Awake time as of now: what the looks counted, and what has passed since the last, capped as a look's own step is. */
  awakeNow() {
    return this.awake + this.sinceLook();
  }

  /** Time since the last look (or since the watch was armed), never more than one look's worth. */
  sinceLook() {
    return Math.min(Math.max(0, clock.now() - this.lookedAt), TICK_MS);
  }

  record(chatId) {
    let r = this.records.get(chatId);
    if (!r)
      this.records.set(
        chatId,
        (r = { calls: new Set(), lanes: new Map(), cards: new Map(), told: new Set(), quiet: 0, quietKey: null, moved: true }),
      );
    return r;
  }

  progressed(r) {
    Object.assign(r, { quiet: 0, quietKey: null, moved: true });
  }

  /** What belongs to the turn that ran: its open calls and its streaks. Cards are read from the chat itself. */
  endTurn(chatId, r) {
    r.calls.clear();
    r.lanes.clear();
    this.progressed(r);
    this.tools.forget(chatId);
  }

  /** The cards waiting now: a new one starts at nothing waited, an answered one goes. */
  readCards(chatId, r) {
    const cards = cardsOf(this.orch.o.controller.state.get(chatId));
    for (const id of r.cards.keys()) if (!cards.includes(id)) r.cards.delete(id);
    for (const id of cards) if (!r.cards.has(id)) r.cards.set(id, 0);
  }

  /** A harness's live event (ChatController onLiveEvent). */
  event(family, e) {
    if (!this.enabled()) return;
    const read = this.tools.read(family, e);
    if (!read) return;
    // armed first: a streak's awake time is read against the watch's own looks
    this.arm();
    const r = this.record(read.chatId);
    for (const signal of read.signals)
      if (signal.type === 'turn') this.seenFromStart.add(read.chatId);
      else this.apply(r, signal);
    if (read.signals.length) this.evaluate(read.chatId);
  }

  /** @param {any} r @param {Exclude<import('./watchdogEvents.cjs').Signal, { type: 'turn' }>} s */
  apply(r, s) {
    if (s.type === 'progress') return this.progressed(r);
    const call = `${s.lane}\n${s.id}`;
    if (s.type === 'start') return void r.calls.add(call);
    r.calls.delete(call);
    // each sub-agent's calls run in a row of their own
    const lane = r.lanes.get(s.lane) ?? { same: null, times: 0, since: 0, fails: 0, loop: null, failing: null };
    r.lanes.set(s.lane, lane);
    const now = this.awakeNow();
    if (s.same !== null && s.same === lane.same) lane.times++;
    else Object.assign(lane, { same: s.same, times: s.same === null ? 0 : 1, since: now, loop: null });
    if (s.failed === true) lane.fails++;
    else if (s.failed === false) Object.assign(lane, { fails: 0, failing: null });
    if (lane.times >= REPEATS && now - lane.since > LOOP_MS) lane.loop ??= `loop:${++this.episodes}`;
    if (lane.fails >= FAILURES) lane.failing ??= `failures:${++this.episodes}`;
  }

  /** A chat's turn started waiting on the user (ChatController onAwaitingUser). */
  awaiting(chatId) {
    if (!this.watches(chatId)) return;
    this.readCards(chatId, this.record(chatId));
    this.arm();
  }

  /** An input is about to reach a chat: a new turn starts its streaks afresh, a word steered into one is progress. */
  input(chatId, kind) {
    if (!this.watches(chatId)) return;
    const r = this.record(chatId);
    if (kind === 'turn') {
      this.endTurn(chatId, r);
      this.seenFromStart.add(chatId);
    } else this.progressed(r);
    this.evaluate(chatId);
    this.arm();
  }

  /** A chat's turn ended or its harness quit: what stalled in it is over, and a parent that is idle now may be told. */
  ended(chatId) {
    if (!this.enabled()) return;
    const r = this.records.get(chatId);
    if (r) this.endTurn(chatId, r);
    // the turn that follows one seen to end is seen from its start, however it starts
    if (this.watches(chatId)) this.seenFromStart.add(chatId);
    if (this.orch.journal.child(chatId)) this.evaluate(chatId);
    this.orch.o.defer(() => this.tell(chatId));
  }

  /** A chat was deleted: nothing about it is told any more. */
  forget(chatId) {
    this.records.delete(chatId);
    this.seenFromStart.delete(chatId);
    this.tools.forget(chatId);
    if (!this.orch.unavailable && noted(this.orch.journal.data, chatId))
      this.orch.safely('drop the note of a deleted stalled session', () => this.orch.journal.change((d) => dropNotes(d, chatId)));
  }

  /** Continue a parent whose note of a stalled session waits, when it may be continued (wake.cjs). */
  tell(parentId) {
    if (this.enabled()) this.orch.safely('tell a chat of a stalled session', () => wakeForStall(this.orch, parentId));
  }

  /**
   * What a watched chat may be stalled on, the card first, then a loop, failures and quiet; null when on nothing.
   * @returns {{ kind: 'card' | 'loop' | 'failures' | 'quiet', key: string } | null}
   */
  signalOf(r) {
    for (const [id, waited] of r.cards) if (waited >= CARD_MS) return { kind: 'card', key: `card:${id}` };
    const lanes = [...r.lanes.values()];
    const loop = lanes.find((l) => l.loop)?.loop;
    if (loop) return { kind: 'loop', key: loop };
    const failing = lanes.find((l) => l.failing)?.failing;
    if (failing) return { kind: 'failures', key: failing };
    if (r.quiet < QUIET_MS) return null;
    r.quietKey ??= `quiet:${++this.episodes}`;
    return { kind: 'quiet', key: r.quietKey };
  }

  /**
   * Bring the journal up to what `chatId` is stalled on now. A stall is written to the session for its card, and noted
   * for its parent once, at most once per NOTE_EVERY_MS for a session; one that is over leaves both.
   */
  evaluate(chatId) {
    const { orch } = this;
    const r = this.records.get(chatId);
    if (r) this.readCards(chatId, r);
    const child = orch.journal.child(chatId);
    const found = r && this.watches(chatId) ? this.signalOf(r) : null;
    if (!found) {
      if (child?.stall) this.clear(chatId);
      return;
    }
    const at = orch.o.now();
    const due = !r.told.has(found.key) && at - (child.stallToldAt ?? -Infinity) >= NOTE_EVERY_MS;
    const same = child.stall?.key === found.key;
    // a session holds a running slot while its turn is on (runningCap.cjs): a card waiting behind it says so
    const slot = turnOn(orch.o.controller.state.get(chatId).turn);
    if (same && !due && child.stall.slot === slot) return;
    const parentId = /** @type {{ parentId: string }} */ (liveParentOf(orch.journal, chatId, orch.archived)).parentId;
    const committed = orch.safely('note a stalled linked session', () =>
      orch.journal.change((d) => {
        d.children[chatId].stall = { ...found, slot, at: same ? child.stall.at : at };
        if (!due) return;
        dropNotes(d, chatId);
        const body = stallText({ title: child.title, name: nameOf(orch.journal, chatId), chatId, kind: found.kind });
        addNote(d, parentId, { childId: chatId, stall: chatId, body, at, wakes: true });
        d.children[chatId].stallToldAt = at;
      }),
    );
    if (!committed || !due) return;
    r.told.add(found.key);
    orch.o.defer(() => this.tell(parentId));
  }

  clear(chatId) {
    this.orch.safely('clear a stall that is over', () =>
      this.orch.journal.change((d) => {
        delete d.children[chatId]?.stall;
        dropNotes(d, chatId);
      }),
    );
  }

  arm() {
    if (this.timer || !this.enabled()) return;
    this.lookedAt = clock.now();
    this.timer = clock.setTimeout(() => {
      this.timer = null;
      this.orch.safely('look at the linked sessions that run', () => this.look());
    }, TICK_MS);
    this.timer?.unref?.();
  }

  /** One look at every linked session that runs or waits, adding the awake time since the last to what it waited. */
  look() {
    const { orch } = this;
    const step = this.sinceLook();
    this.awake += step;
    this.lookedAt = clock.now();
    if (!this.enabled()) return this.reset();
    const { children } = orch.journal.data;
    const ids = new Set([
      ...this.records.keys(),
      ...orch.o.controller.state.all().filter((id) => children[id]),
      ...Object.keys(children).filter((id) => children[id].stall),
    ]);
    for (const id of ids) this.lookAt(id, step);
    for (const parentId of waitingParents(orch.journal.data)) this.tell(parentId);
    if (this.records.size || waitingParents(orch.journal.data).length) this.arm();
  }

  lookAt(chatId, step) {
    const watched = this.watches(chatId);
    const s = watched ? this.orch.o.controller.state.get(chatId) : null;
    if (!s || (!turnOn(s.turn) && !cardsOf(s).length)) {
      this.records.delete(chatId);
      this.tools.forget(chatId);
      if (this.orch.journal.child(chatId)?.stall) this.clear(chatId);
      return;
    }
    const r = this.record(chatId);
    // a question can wait on a chat with no turn running; nothing of a turn is left then
    if (!turnOn(s.turn)) this.endTurn(chatId, r);
    for (const [id, waited] of r.cards) r.cards.set(id, waited + step);
    const quiet =
      this.seenFromStart.has(chatId) && !r.moved && s.turn === 'running' && !r.calls.size && !cardsOf(s).length && !inBackground(s);
    if (quiet) r.quiet += step;
    else Object.assign(r, { quiet: 0, quietKey: null });
    r.moved = false;
    this.evaluate(chatId);
  }

  /** Forget everything seen and take every stall off the journal: at startup, and when the flag is turned off. */
  reset() {
    this.records.clear();
    this.tools.pending.clear();
    const { data } = this.orch.journal;
    if (this.orch.unavailable || !(Object.values(data.children).some((c) => c.stall) || waitingParents(data).length)) return;
    this.orch.safely('clear the stalls of linked sessions', () =>
      this.orch.journal.change((d) => {
        for (const [id, c] of Object.entries(d.children)) {
          delete c.stall;
          dropNotes(d, id);
        }
      }),
    );
  }
}

/**
 * The watchdog beside the hooks the orchestrator and others have on the controller. What was seen before the app quit
 * is gone with its turns and cards, so no stall is carried over.
 * @param {{ orchestrator: any, controller: any, chatDeletion?: any }} o
 */
function attachWatchdog({ orchestrator, controller, chatDeletion }) {
  const watchdog = new Watchdog(orchestrator, controller);
  const quietly =
    (what, fn) =>
    (...args) =>
      void orchestrator.safely(what, () => fn(...args));
  addHook(
    controller,
    'onLiveEvent',
    quietly('watch a linked session', (family, e) => watchdog.event(family, e)),
  );
  addHook(
    controller,
    'onAwaitingUser',
    quietly('watch a card of a linked session', (id) => watchdog.awaiting(id)),
  );
  addGuard(
    controller,
    'beforeDispatch',
    quietly('watch a turn of a linked session', (e) => watchdog.input(e.chatId, e.kind)),
  );
  addHook(
    controller,
    'onFinished',
    quietly("end the watch over a linked session's turn", (e) => watchdog.ended(e.chatId)),
  );
  addHook(
    controller,
    'onCrash',
    quietly('end the watch over a linked session that quit', (id) => watchdog.ended(id)),
  );
  if (chatDeletion)
    addHook(
      chatDeletion,
      'onDeleted',
      quietly('stop watching a deleted chat', (receipt) => watchdog.forget(receipt.chatId)),
    );
  watchdog.reset();
  return watchdog;
}

module.exports = { Watchdog, attachWatchdog, TICK_MS, QUIET_MS, CARD_MS, NOTE_EVERY_MS, REPEATS, LOOP_MS, FAILURES };
