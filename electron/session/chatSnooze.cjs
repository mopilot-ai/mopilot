// Chat snooze: main owns it. A snoozed chat is out of the sidebar's lists and the attention feed until its time, and comes back early when it needs an approval, asks a question or fails; it is marked back until opened, unless it is in front of the person then. The sessions a chat started go and wait with it. The state is chat meta, so every window and a paired phone read it, and it survives a restart: a time that passed while the Mac slept or the app was closed is woken on the next check.
'use strict';
const { clock } = require('../platform/ports/clock.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { isSnoozed, snoozeOf, validUntil } = require('../../shared/snooze.mjs');

/** The longest wait between looks at the clock: a timer that ran while the Mac slept fires late, so a look is never far off. */
const LOOK_MS = 5 * 60_000;
/** The shortest wait between looks. */
const MIN_WAIT_MS = 1000;
/** setTimeout's longest wait. */
const MAX_TIMER_MS = 2 ** 31 - 1;

class ChatSnooze {
  /**
   * @param {object} o
   * @param {{ records: Map<string, { meta?: any }>, patchMeta: (chatId: string, patch: Record<string, unknown>) => boolean, isDeleted?: (chatId: string) => boolean }} o.chats main's chat store
   * @param {(chatId: string) => boolean} [o.waiting] the chat waits on the person (an approval or a question): it cannot be snoozed then
   * @param {(chatId: string) => boolean} [o.seen] the person is looking at the chat: it comes back without the mark
   * @param {(chatId: string) => string | null} [o.parentOf] the chat that started this one and still hears from it
   * @param {() => number} [o.now]
   */
  constructor({ chats, waiting = () => false, seen = () => false, parentOf = () => null, now = () => clock.now() }) {
    this.chats = chats;
    this.waiting = waiting;
    this.seen = seen;
    this.parentOf = parentOf;
    this.now = now;
    /** @type {unknown} */
    this.timer = null;
    this.check();
  }

  /** @param {string} chatId */
  meta(chatId) {
    return this.chats.records.get(chatId)?.meta;
  }

  /** @param {string} chatId */
  isSnoozed(chatId) {
    return isSnoozed(this.meta(chatId)?.snooze);
  }

  /**
   * Snooze a chat until a time. Refused (with the reason) for a time that is not ahead, a chat that is gone or archived, or one that waits on the person.
   * @param {string} chatId @param {unknown} until
   * @returns {{ ok: true, until: number } | { ok: false, reason: 'time' | 'gone' | 'waiting' }}
   */
  snooze(chatId, until) {
    const now = this.now();
    if (!validUntil(until, now)) return { ok: false, reason: 'time' };
    const meta = this.meta(chatId);
    // a chat without a record yet (a terminal session nothing has marked) gets one from the write
    if (this.chats.isDeleted?.(chatId) || typeof meta?.archived === 'number') return { ok: false, reason: 'gone' };
    if (this.waiting(chatId)) return { ok: false, reason: 'waiting' };
    this.chats.patchMeta(chatId, { snooze: { until, at: now, back: null } });
    // the store refuses a record it cannot write (a newer version's, an unreadable file): nothing was snoozed then
    if (snoozeOf(this.meta(chatId)?.snooze)?.until !== until) return { ok: false, reason: 'gone' };
    this.arm();
    return { ok: true, until };
  }

  /** The chat is out of snooze: the person brought it back, or opened it after it came back. True when it had a snooze or a back mark; throws when the store refuses the write. @param {string} chatId */
  clear(chatId) {
    if (!snoozeOf(this.meta(chatId)?.snooze)) return false;
    // patchMeta-changes: the chat has a snooze here, so taking it away changes the record; false only means it cannot be saved
    if (!this.chats.patchMeta(chatId, { snooze: null })) throw new Error("The chat's snooze could not be saved");
    this.arm();
    return true;
  }

  /** The chat was opened: a back mark is done with (a chat still snoozed stays so: only Bring back ends that). @param {string} chatId */
  opened(chatId) {
    return snoozeOf(this.meta(chatId)?.snooze)?.back != null && this.clear(chatId);
  }

  /**
   * A snoozed chat comes back now, marked with why until it is opened. A session that needs the person also brings back
   * the chats above it, which hold it in the Snoozed row. Nothing for a chat that is not snoozed.
   * @param {string} chatId @param {'time' | 'approval' | 'question' | 'failed'} reason
   */
  wake(chatId, reason) {
    const asks = reason === 'approval' || reason === 'question';
    const done = new Set();
    let woke = false;
    for (let id = /** @type {string | null} */ (chatId); id && !done.has(id); id = asks ? this.parentOf(id) : null) {
      done.add(id);
      woke = this.wakeOne(id, reason) || woke;
    }
    return woke;
  }

  /** @param {string} chatId @param {string} reason */
  wakeOne(chatId, reason) {
    if (!this.isSnoozed(chatId)) return false;
    // a chat in front of the person is not marked: there is nothing to tell them
    const snooze = this.seen(chatId) ? null : { until: null, at: this.now(), back: reason };
    // patchMeta-changes: the chat is snoozed here, and what is written (a back mark, or nothing) never equals that
    const changed = this.chats.patchMeta(chatId, { snooze });
    this.arm();
    return changed;
  }

  /** Wakes every chat whose time has come (also after the Mac slept), drops the mark of one now in front of the person, then waits for the next. */
  check() {
    const now = this.now();
    for (const [chatId, record] of this.chats.records) {
      const s = snoozeOf(record.meta?.snooze);
      try {
        if (s?.until != null && s.until <= now) this.wake(chatId, 'time');
        else if (s?.back != null && this.seen(chatId)) this.clear(chatId);
      } catch (error) {
        noteIgnored('wake a snoozed chat at its time', error);
      }
    }
    this.arm();
  }

  /** The soonest time any chat is snoozed until, or null. */
  next() {
    /** @type {number | null} */
    let soonest = null;
    for (const [, record] of this.chats.records) {
      const until = snoozeOf(record.meta?.snooze)?.until;
      if (until != null && (soonest === null || until < soonest)) soonest = until;
    }
    return soonest;
  }

  arm() {
    if (this.timer) clock.clearTimeout(/** @type {any} */ (this.timer));
    this.timer = null;
    const next = this.next();
    if (next === null) return;
    // never sooner than a second: a chat that cannot be woken (its record unreadable) must not make this spin
    const wait = Math.min(Math.max(next - this.now(), MIN_WAIT_MS), LOOK_MS, MAX_TIMER_MS);
    const timer = clock.setTimeout(() => {
      this.timer = null;
      this.check();
    }, wait);
    /** @type {any} */ (timer).unref?.();
    this.timer = timer;
  }

  stop() {
    if (this.timer) clock.clearTimeout(/** @type {any} */ (this.timer));
    this.timer = null;
  }
}

module.exports = { ChatSnooze, LOOK_MS };
