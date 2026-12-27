// The line for the Mac: a chat that finds the screen or an app in use by another chat waits its turn, first come first served, and never deadlocks.
const { ToolError } = require('../contract/registry.cjs');
const { checkAct, shuttingDown } = require('../contract/actionGuard.cjs');
const { waitForHandBack } = require('./takeoverWait.cjs');

/** How long a call waits for another chat to let go before it is answered as busy. */
const DESK_WAIT_MS = 5 * 60_000;
/** How often a waiting call looks again by itself (a lock whose turn ended is let go without telling anyone). */
const DESK_POLL_MS = 1000;
/** The wait key of the whole screen; an app is `app:<lowercased bundle id>`. */
const SCREEN = 'screen';

/**
 * What the model is told when its call waited: the other chat may have changed the screen, so nothing was done.
 * @param {string} what
 */
const waitedFor = (what) =>
  new ToolError(
    `${what} was in use by another chat. Nothing was done: the screen may have changed, so take a new screenshot, then go on.`,
    'changed',
  );

/**
 * @typedef {{ chat: string, key: string }} Hold a chat holding a resource
 * @typedef {{ chatId: string, wants: string[], holds: () => Hold[], waiting: boolean, on: Set<string> }} Ticket
 */

class DeskQueue {
  /** @param {{ ms?: number, pollMs?: number }} [o] */
  constructor(o = {}) {
    this.ms = o.ms ?? DESK_WAIT_MS;
    this.pollMs = o.pollMs ?? DESK_POLL_MS;
    /** The app is shutting down: every waiting call gives up. */
    this.closed = false;
    /** @type {Set<Ticket>} calls that want the screen or an app, in the order they came */
    this.tickets = new Set();
    /** @type {Set<(err?: Error) => void>} */
    this.waiters = new Set();
  }

  /** Something may have been let go (or a call stopped): every waiting call looks again. */
  wake() {
    for (const done of [...this.waiters]) done();
  }

  /** The chats with a call waiting now: a person's Esc stops them too. */
  waitingChats() {
    return [...new Set([...this.tickets].filter((t) => t.waiting).map((t) => t.chatId))];
  }

  /**
   * The chats `t` waits for now: who holds what it wants, and calls that came first for the same thing. What its own chat
   * already holds is not waited for: the chat others wait for goes on working.
   * @param {Ticket} t
   * @returns {{ held: string[], all: string[] }}
   */
  blockers(t) {
    const now = t.holds();
    const held = now.filter((h) => h.chat !== t.chatId).map((h) => h.chat);
    const needs = t.wants.filter((k) => !now.some((h) => h.key === k && h.chat === t.chatId));
    const ahead = [];
    for (const w of this.tickets) {
      if (w === t) break;
      if (w.waiting && w.chatId !== t.chatId && needs.some((k) => w.on.has(k))) ahead.push(w.chatId);
    }
    return { held, all: [...new Set([...held, ...ahead])] };
  }

  /**
   * Whether waiting would close a circle: a chat that `t` waits for waits (through others) for something t's chat holds.
   * @param {Ticket} t
   */
  circle(t) {
    const seen = new Set();
    const stack = this.blockers(t).all;
    while (stack.length) {
      const chat = /** @type {string} */ (stack.pop());
      if (chat === t.chatId) return true;
      if (seen.has(chat)) continue;
      seen.add(chat);
      for (const w of this.tickets) if (w.waiting && w.chatId === chat) stack.push(...this.blockers(w).all);
    }
    return false;
  }

  /**
   * Gets in line for `wants`. Without anyone in the way the call goes on at once (nothing awaited: it takes what it wants in
   * the same tick). Otherwise `waited` settles when the way is clear: the strip says the call waits, and it fails like today's
   * refusal (`busy`) when the wait would close a circle or runs out, and when the call is stopped. Call `leave()` when done.
   * @param {object} o
   * @param {string} o.chatId
   * @param {string[]} o.wants the wait keys of the screen and the app the call needs
   * @param {() => Hold[]} o.holds who holds them now, the chat itself included
   * @param {(holder: string) => InstanceType<typeof ToolError>} o.busy the refusal for a wait that cannot end well
   * @param {(holder: string) => void} o.onWait the call waits for this chat (again, when the holder changes)
   * @param {() => void} o.onEnd the wait ended, however
   * @param {AbortSignal | null} [o.signal]
   * @returns {{ waited: Promise<void> | null, leave: () => void }}
   */
  enter({ chatId, wants, holds, busy, onWait, onEnd, signal = null }) {
    /** @type {Ticket} */
    const t = { chatId, wants, holds, waiting: false, on: new Set() };
    this.tickets.add(t);
    const leave = () => {
      if (this.tickets.delete(t)) this.wake();
    };
    const b = this.blockers(t);
    if (!b.all.length) return { waited: null, leave };
    const deadline = Date.now() + this.ms;
    const waited = (async () => {
      let last = /** @type {string | undefined} */ (undefined);
      try {
        for (let now = b; now.all.length; now = this.blockers(t)) {
          const holder = now.held[0] ?? now.all[0];
          if (this.circle(t) || Date.now() >= deadline) throw busy(holder);
          t.on = new Set(
            t
              .holds()
              .filter((h) => h.chat !== chatId)
              .map((h) => h.key),
          );
          if (holder !== last) onWait(holder);
          t.waiting = true;
          last = holder;
          await waitForHandBack(this.waiters, { signal, ms: Math.min(this.pollMs, deadline - Date.now()), capMessage: 'poll' }).catch(
            (e) => {
              if (e?.code !== 'busy' || e.message !== 'poll') throw e;
            },
          );
          // Stop, Esc, the turn's end, the app closing: checked after every wait, not only before it
          checkAct('waiting for another chat');
          if (this.closed) throw shuttingDown();
        }
      } finally {
        t.waiting = false;
        onEnd();
      }
    })();
    return { waited, leave };
  }

  /**
   * Whether nobody is in the way now. The desktop_* tools ask this inside the queue all chats' calls share (DesktopControl.serial):
   * a wait there would hold up the very chat it waits for, so a call with someone in the way leaves that queue, then waits here.
   * @param {Pick<Parameters<DeskQueue['enter']>[0], 'chatId' | 'wants' | 'holds'>} o
   */
  clear({ chatId, wants, holds }) {
    return !this.blockers({ chatId, wants, holds, waiting: false, on: new Set() }).all.length;
  }

  /**
   * enter(), then `take` (at once when nobody is in the way). A call that had to wait does nothing more once the way is clear:
   * the screen may have changed under it, so it is told to take a new screenshot (`what` was in use).
   * @template T
   * @param {Parameters<DeskQueue['enter']>[0]} o
   * @param {string} what
   * @param {() => T} take
   * @param {() => Promise<void>} giveBack runs before a wait: a chat that waits gives the screen back, so nobody waits for it in turn
   * @returns {Promise<Awaited<T>>}
   */
  async run(o, what, take, giveBack) {
    if (!this.clear(o)) await giveBack();
    const q = this.enter(o);
    try {
      if (q.waited !== null) {
        await q.waited;
        throw waitedFor(what);
      }
      return await take();
    } finally {
      q.leave();
    }
  }
}

/**
 * The chat's strip while its call waits: "in use by <chat>" with the holder's chat id, then what it showed before (a take-over
 * or a permission card is never covered). Nothing stale is left behind: onEnd puts the strip back however the wait ended.
 * @param {{ onActivity: (chatId: string, a: object | null) => void, session?: (chatId: string) => any, queue?: { waitingChats: () => string[] } }} cu
 * @param {string} chatId
 * @param {string} app what the strip names
 */
function waitingStrip(cu, chatId, app) {
  /** @type {any} */
  let before = null;
  let shown = false;
  return {
    onWait: (/** @type {string | null} */ holder) => {
      const now = cu.session?.(chatId)?.computer;
      if (!shown && (now?.state === 'takeover' || now?.state === 'permission')) return;
      if (!shown) before = now?.state === 'waiting' ? null : (now ?? null);
      shown = true;
      cu.onActivity(chatId, { app, state: 'waiting', holder });
    },
    onEnd: () => {
      if (!shown) return;
      shown = false;
      // another call of the chat still waits: the strip is that one's now
      if (cu.queue?.waitingChats().includes(chatId)) return;
      if (cu.session?.(chatId)?.computer?.state === 'waiting') cu.onActivity(chatId, before);
    },
  };
}

module.exports = { waitingStrip, DeskQueue, DESK_WAIT_MS, DESK_POLL_MS, SCREEN, waitedFor };
