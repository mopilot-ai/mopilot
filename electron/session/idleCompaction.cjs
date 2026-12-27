// Compacts a long Claude Code chat that sits idle just before its prompt cache runs out (Settings → Claude Code), so the message that comes back after the wait re-reads a short context instead of a long one: main's timer, the chat's holds, and the one compaction per idle period.
const crypto = require('node:crypto');
const { clock } = require('../platform/ports/clock.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { idleCompactDue } = require('../../shared/cacheIdle.mjs');
const { goalHolds } = require('./goalStatus.cjs');
const { guardInput } = require('./contract/inputGuard.cjs');

/** How often the chats are looked at: short enough for the five-minute cache lifetime and its one-minute lead. */
const TICK_MS = 20_000;
/** A background task in these states is over. */
const TASK_OVER = new Set(['completed', 'failed', 'stopped', 'killed', 'cancelled', 'error']);

/**
 * @typedef {object} IdleCompactionDeps
 * @property {() => boolean} enabled the setting
 * @property {() => Iterable<{ chatId: string, snapshot: any }>} snapshots each chat's newest Claude Code context snapshot
 * @property {any} state the session store (electron/session/state.cjs)
 * @property {(s: any) => boolean} busy whether a turn is running or waiting for the user
 * @property {(chatId: string) => boolean} typing whether anyone may be writing in the chat's composer (the window's own answer)
 * @property {(chatId: string) => { perUse: boolean, left: number | null }} account how the chat is paid for (per use: never spent on
 *   a compaction nobody asked for) and the fraction of its account's usage left, null when not known
 * @property {(chatId: string, item: object) => Promise<{ action?: string } | undefined> | { action?: string } | undefined} send
 * @property {(chatId: string) => boolean} [held] whether the chat is one the controller would hold, refuse or queue a message for (not listed, being moved, a machine's, Voice's, its folder being changed)
 * @property {(chatId: string) => boolean} [claudeOwns] whether Claude Code's own setting for compacting an idle session is on for the chat: its own compaction does this, ours holds
 * @property {(chatId: string) => boolean} [sameCache] whether the chat's next turn runs on the model, effort and login of the last one, so it reads the cache a compaction would build on (false: it does not)
 * @property {(chatId: string, text: string) => any} [make] the item to send for the command, as the app shows it (a hidden authored input)
 * @property {() => number} [now]
 */

class IdleCompaction {
  /** @param {IdleCompactionDeps} o */
  constructor(o) {
    this.o = o;
    this.now = o.now ?? (() => clock.now());
    /** @type {Map<string, unknown>} chat → the cache stamp (its last request) it was compacted for: one compaction per idle period */
    this.done = new Map();
    this.timer = null;
  }

  start() {
    if (this.timer) return;
    this.timer = clock.setInterval(() => this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clock.clearInterval(this.timer);
    this.timer = null;
  }

  /** The chat is gone: its idle period is no one's to remember. */
  forget(chatId) {
    this.done.delete(chatId);
  }

  /** What holds a chat's idle compaction back: anything running, waiting for or owed to the user. */
  holds(chatId) {
    const { state } = this.o;
    if (goalHolds(state.goalStatus(chatId))) return { busy: true, held: false };
    if (!state.has(chatId)) return { busy: false, held: true };
    const s = state.get(chatId);
    const tasks = s.tasks.some((t) => !TASK_OVER.has(String(t.status)));
    const busy = this.o.busy(s) || s.queue.length > 0 || tasks || s.approvals.length > 0 || s.questions.length > 0 || !!s.backgroundWork;
    // the chat's own native app or Remote Control has it, or the controller would hold, refuse or queue what is sent to it
    const elsewhere = !!s.runningElsewhere || ['on', 'offline'].includes(s.remoteControl?.state);
    const other = this.o.held?.(chatId) === true || this.o.claudeOwns?.(chatId) === true || this.o.sameCache?.(chatId) === false;
    return { busy, held: s.compaction !== null || !!s.pendingSwitch || !!s.switching || elsewhere || other };
  }

  /** One look at every chat. Returns the chats it started a compaction in. */
  tick() {
    const started = [];
    if (!this.o.enabled()) return started;
    const now = this.now();
    for (const { chatId, snapshot } of this.o.snapshots()) {
      try {
        const { busy, held } = this.holds(chatId);
        const due = idleCompactDue({
          snapshot,
          now,
          enabled: true,
          busy,
          held,
          typing: this.o.typing(chatId),
          ...this.o.account(chatId),
          done: this.done.get(chatId),
        });
        if (!due) continue;
        // one per idle period, whatever the compaction does: a failed one is the user's to retry, not main's to repeat
        this.done.set(chatId, snapshot.cache.at);
        void this.compact(chatId);
        started.push(chatId);
      } catch (error) {
        noteIgnored('compact an idle chat before its cache expires', error);
      }
    }
    return started;
  }

  /**
   * The compaction is silent (opts.silent): the turn it makes is told to no one that follows a turn's end (userTurn.cjs
   * finishTurn), and its row says main started it for as long as that turn runs (contextService.cjs compactionSizes). A
   * refused one leaves nothing behind to mark: the next the user asks for is theirs.
   */
  compact(chatId) {
    const made = this.o.make?.(chatId, '/compact') ?? { id: crypto.randomUUID(), text: '/compact', attachments: [], opts: {} };
    const item = { ...made, opts: { ...made.opts, human: false, retainInMain: true, silent: true, compact: { args: '' } } };
    // the last look is taken again at the start, after the awaits on the way: the person may have begun typing or switched the setting off
    guardInput(item, () => this.o.enabled() && !this.o.typing(chatId));
    const sent = (async () => this.o.send(chatId, item))();
    sent.catch((error) => noteIgnored('compact an idle chat before its cache expires', error));
    return sent;
  }
}

module.exports = { IdleCompaction, TICK_MS };
