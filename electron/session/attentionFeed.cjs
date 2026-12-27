// The attention feed: one list of the chats that need the person, on every harness and machine. Waiting cards are derived from live session state and Host chat rows, so answering one anywhere clears it; turns that finished or failed unwatched are recorded here and kept across a restart until the chat is seen.
'use strict';
const path = require('node:path');
const { noteIgnored } = require('../ignored.cjs');
const { writePrivate, readStoreFile } = require('../platform/fsutil.cjs');
const { mkdirPrivate } = require('../platform/privateFiles.cjs');
const { clock } = require('../platform/ports/clock.cjs');
const { needOf, sortAttention, NEED_KEYS } = require('../../shared/attention.mjs');
const { appChatId } = require('../../shared/host/chatIds.mjs');
const { prefixUnits } = require('../../shared/textPrefix.mjs');

/** Unseen outcomes kept; the oldest go first. */
const KEEP = 100;
/** How often unseen outcomes look whether the person came back to a chat already on screen. */
const LOOK_MS = 5_000;
const OUTCOMES = new Set(['finished', 'failed']);
const text = (/** @type {unknown} */ v, max = 180) => prefixUnits(typeof v === 'string' ? v : '', max);

/** @typedef {{ kind: 'finished' | 'failed', at: number, title: string, detail: string }} Outcome */
/** @typedef {{ kind: 'approval' | 'question' | 'handoff', at: number, detail?: string }} Need */

class AttentionFeed {
  /**
   * @param {object} o
   * @param {string} o.file where unseen outcomes are kept
   * @param {(chatId: string) => any} o.session the chat's live session state, or null
   * @param {(chatId: string) => { title: string, unread?: boolean } | false | null} o.chat the chat as listed now; false for one never listed (archived, deleted, or with its own surface, MoMo's); null for one this Mac has no record of
   * @param {(chatId: string) => boolean} o.seen the person is looking at the chat: a focused window shows it and the Mac is in use
   * @param {(chatId: string) => boolean} [o.quiet] the chat's turn is one main started on its own (a compaction of an idle chat): it supersedes nothing the person has not seen
   * @param {(chatId: string) => boolean} [o.isLinkedChild] a session another chat started and still reports to: its finished turns are the parent's news
   * @param {(items: import('../../shared/attention.mjs').AttentionItem[]) => void} o.publish told when the list changed
   * @param {(chatId: string) => boolean} [o.snoozed] the chat is snoozed: nothing of it is listed (so neither counted nor badged) until it wakes
   * @param {(chatId: string, reason: 'approval' | 'question' | 'failed') => void} [o.wake] a snoozed chat needs the person or failed: it comes back
   * @param {() => number} [o.now]
   */
  constructor({
    file,
    session,
    chat,
    seen,
    quiet = () => false,
    isLinkedChild = () => false,
    snoozed = () => false,
    wake = () => undefined,
    publish,
    now = Date.now,
  }) {
    this.file = file;
    this.session = session;
    this.chat = chat;
    this.seen = seen;
    this.quiet = quiet;
    this.isLinkedChild = isLinkedChild;
    this.snoozed = snoozed;
    this.wakeChat = wake;
    this.publish = publish;
    this.now = now;
    /** @type {Map<string, Need>} local chats waiting on the person */
    this.needs = new Map();
    /** @type {Map<string, Need>} local chats holding a step only the person finishes, which outlives its turn (needsYou.cjs) */
    this.handoffs = new Map();
    /** @type {Map<string, { title: string, machine: string, host: { machineId: string, chatId: string } }>} every chat the machines' Hosts list */
    this.rows = new Map();
    /** @type {Map<string, number>} since when a Host has listed the chat as waiting */
    this.remote = new Map();
    /** @type {Map<string, number>} since when a terminal chat's agent has waited */
    this.terminals = new Map();
    /** @type {Map<string, Outcome>} */
    this.outcomes = new Map();
    /** @type {Map<string, boolean>} each chat's saved unread mark as last heard, to see it being cleared */
    this.unread = new Map();
    /** @type {Map<string, string>} each chat's turn phase as last heard */
    this.turns = new Map();
    /** @type {any} */
    this.timer = null;
    this.sent = '[]';
    this.load();
    this.arm();
  }

  load() {
    // a file that cannot be read is recorded and copied aside; the feed then starts empty
    const saved = readStoreFile(this.file, 'the attention feed').data?.outcomes;
    for (const o of Array.isArray(saved) ? saved.slice(-KEEP) : [])
      if (typeof o?.chatId === 'string' && OUTCOMES.has(o.kind) && Number.isFinite(o.at))
        this.outcomes.set(o.chatId, { kind: o.kind, at: o.at, title: text(o.title), detail: text(o.detail) });
  }

  save() {
    try {
      mkdirPrivate(path.dirname(this.file));
      writePrivate(this.file, JSON.stringify({ outcomes: [...this.outcomes].map(([chatId, o]) => ({ chatId, ...o })) }));
    } catch (error) {
      noteIgnored('save the attention feed', error);
    }
  }

  /** A session patch main published. @param {{ chatId: string, patch: Record<string, any> }} p */
  onSessionPatch({ chatId, patch }) {
    if (!NEED_KEYS.some((k) => Object.hasOwn(patch, k))) return;
    const state = this.session(chatId);
    const kind = needOf(state);
    const had = this.needs.get(chatId);
    if (!kind) this.needs.delete(chatId);
    else if (had?.kind !== kind) {
      this.needs.set(chatId, { kind, at: this.now() });
      this.wake(chatId, kind);
    }
    const turn = state?.turn;
    if (turn && turn !== this.turns.get(chatId)) {
      this.turns.set(chatId, turn);
      // new work supersedes how the last turn ended, unless it is main's own and silent; a harness that quit is a failure nobody else announces
      if (turn === 'running' && !this.quiet(chatId)) this.drop(chatId);
      else if (turn === 'crashed') {
        this.wake(chatId, 'failed');
        this.record(chatId, 'failed', { detail: state.crashed });
      }
    }
    this.refresh();
  }

  /** The chat holds a step for the person (a sign-in handed to them), or nothing any more (null). @param {string} chatId @param {string | null} step */
  held(chatId, step) {
    const had = this.handoffs.get(chatId);
    if (step) {
      this.handoffs.set(chatId, { kind: 'handoff', at: had?.at ?? this.now(), detail: text(step) });
      // a sign-in or another step handed to the person brings a snoozed chat back, as an approval does
      if (!had) this.wake(chatId, 'approval');
    } else this.handoffs.delete(chatId);
    this.refresh();
  }

  /** A terminal chat's state as windows see it: an agent waiting is a card, one working again supersedes how it last ended. @param {{ chatId: string, status: string | null }} view */
  onTerminal({ chatId, status }) {
    if (status !== 'waiting') this.terminals.delete(chatId);
    else if (!this.terminals.has(chatId)) {
      this.terminals.set(chatId, this.now());
      this.wake(chatId, 'approval');
    }
    if (status === 'working') this.drop(chatId);
    this.refresh();
  }

  /** A snoozed chat needs the person or failed: it comes back. A failure to say so costs only that. @param {string} chatId @param {'approval' | 'question' | 'failed'} reason */
  wake(chatId, reason) {
    try {
      this.wakeChat(chatId, reason);
    } catch (error) {
      noteIgnored('wake a snoozed chat', error);
    }
  }

  /** Whether the chat is waiting on the person, wherever the card comes from: snoozing it is refused. @param {string} chatId */
  waiting(chatId) {
    return this.needs.has(chatId) || this.handoffs.has(chatId) || this.terminals.has(chatId) || this.remote.has(chatId);
  }

  /** The chat was deleted: nothing of it is listed again. @param {string} chatId */
  forget(chatId) {
    this.needs.delete(chatId);
    this.handoffs.delete(chatId);
    this.terminals.delete(chatId);
    this.turns.delete(chatId);
    this.unread.delete(chatId);
    this.drop(chatId);
    this.refresh();
  }

  /**
   * Something the Mac would notify about (electron/platform/notify.cjs), before the Notifications setting decides: a
   * finished turn or goal is recorded when the chat is unwatched. Cards that wait come from session state instead, but any
   * notice that asks for the person (an offer of a new session, computer use waiting for an OK) brings a snoozed chat back.
   * @param {string} kind @param {string} chatId @param {Record<string, any>} [opts]
   */
  heard(kind, chatId, opts = {}) {
    if (kind === 'approval' || kind === 'auth') return void this.wake(chatId, 'approval');
    // feed: false marks a notice that is not how a turn ended (a message from another chat)
    if ((kind !== 'turn' && kind !== 'goal') || opts.feed === false) return;
    const failed = kind === 'goal' ? opts.status !== 'complete' : opts.failed === true;
    if (failed) this.wake(chatId, 'failed');
    // a linked session's results are its parent's news; a goal of its that stopped short still needs the person
    if (this.isLinkedChild(chatId) && !(kind === 'goal' && failed)) return;
    // said late (the chat's name was still being read): a newer turn runs, so there is nothing to catch up on
    if (kind === 'turn' && ['running', 'awaitingUser'].includes(this.session(chatId)?.turn)) return;
    this.record(chatId, failed ? 'failed' : 'finished', { title: opts.chatTitle ?? opts.title, detail: opts.body });
    this.refresh();
  }

  /** @param {string} chatId @param {'finished' | 'failed'} kind @param {{ title?: unknown, detail?: unknown }} words */
  record(chatId, kind, { title, detail }) {
    if (this.seen(chatId) || this.chat(chatId) === false) return;
    // an unwatched failure (a goal that stopped short) is not replaced by its turn then ending well
    if (kind === 'finished' && this.outcomes.get(chatId)?.kind === 'failed') return;
    this.outcomes.delete(chatId);
    this.outcomes.set(chatId, { kind, at: this.now(), title: text(title), detail: text(detail) });
    while (this.outcomes.size > KEEP) this.outcomes.delete(/** @type {string} */ (this.outcomes.keys().next().value));
    this.save();
    this.arm();
  }

  /** @param {string} chatId */
  drop(chatId) {
    if (this.outcomes.delete(chatId)) this.save();
  }

  /** What the windows show changed, or the person is back at the Mac: outcomes of chats now being watched are done with. */
  viewed() {
    let changed = false;
    for (const chatId of this.outcomes.keys())
      if (this.seen(chatId)) {
        this.outcomes.delete(chatId);
        changed = true;
      }
    if (changed) this.save();
    this.refresh();
  }

  arm() {
    if (this.timer || !this.outcomes.size) return;
    this.timer = clock.setTimeout(() => {
      this.timer = null;
      this.viewed();
      this.arm();
    }, LOOK_MS);
    this.timer.unref?.();
  }

  /** The person cleared one finished or failed entry, or all of them. A waiting card stays until it is answered. @param {string | null} [chatId] */
  dismiss(chatId = null) {
    if (chatId) this.drop(chatId);
    else if (this.outcomes.size) {
      this.outcomes.clear();
      this.save();
    }
    this.refresh();
  }

  /** A chat's record changed (null: deleted). Clearing its unread mark, wherever it was cleared, clears its outcome. @param {string} chatId @param {{ meta?: any } | null} view */
  chatChanged(chatId, view) {
    const unread = !!view?.meta?.unread;
    if (!view || typeof view.meta?.archived === 'number' || (this.unread.get(chatId) && !unread)) this.drop(chatId);
    if (view) this.unread.set(chatId, unread);
    else this.unread.delete(chatId);
    this.refresh();
  }

  /**
   * The chats of every machine as the Mac's index holds them now. Only a current list says what waits: a machine that
   * stopped answering keeps its rows' names, and its cards come back with it.
   * @param {{ machineId: string, machine: string, state: string, rows: { chatId: string, title: string, state: string }[] }[]} machines
   */
  hostRows(machines) {
    const rows = new Map();
    const waiting = new Map();
    /** @type {string[]} */
    const newlyWaiting = [];
    for (const m of machines)
      for (const row of m.rows) {
        const chatId = appChatId(row.chatId);
        rows.set(chatId, { title: text(row.title), machine: text(m.machine, 60), host: { machineId: m.machineId, chatId: row.chatId } });
        if (row.state === 'attention' && (m.state === 'ready' || m.state === 'partial')) {
          if (!this.remote.has(chatId)) newlyWaiting.push(chatId);
          waiting.set(chatId, this.remote.get(chatId) ?? this.now());
        }
      }
    this.rows = rows;
    this.remote = waiting;
    for (const chatId of newlyWaiting) this.wake(chatId, 'approval');
    this.refresh();
  }

  /** @returns {import('../../shared/attention.mjs').AttentionItem[]} */
  list() {
    /** @type {Map<string, import('../../shared/attention.mjs').AttentionItem>} */
    const items = new Map();
    const add = (/** @type {string} */ chatId, /** @type {Need | Outcome} */ entry) => {
      if (items.has(chatId)) return;
      const chat = this.chat(chatId);
      const row = this.rows.get(chatId);
      // a chat only its machine lists has no record on this Mac; any other without one is gone
      if (chat === false || (!chat && !row)) return;
      // a snoozed chat is out of the lists, the Dock count and the notices until it wakes
      if (this.snoozed(chatId)) return;
      // the saved unread mark, so clearing it later is seen even after a restart
      if (chat && !this.unread.has(chatId)) this.unread.set(chatId, !!chat.unread);
      const words = /** @type {Partial<Outcome>} */ (entry);
      items.set(chatId, {
        chatId,
        kind: entry.kind,
        at: entry.at,
        title: chat?.title || words.title || row?.title || '',
        detail: words.detail || '',
        machine: row?.machine || null,
        host: row?.host ?? null,
      });
    };
    for (const waiting of [this.needs, this.handoffs]) for (const [chatId, need] of waiting) add(chatId, need);
    for (const waiting of [this.terminals, this.remote]) for (const [chatId, at] of waiting) add(chatId, { kind: 'approval', at });
    for (const [chatId, outcome] of this.outcomes) add(chatId, outcome);
    return sortAttention([...items.values()]);
  }

  /** Publishes the list when it changed since last told. */
  refresh() {
    const items = this.list();
    const next = JSON.stringify(items);
    if (next === this.sent) return;
    this.sent = next;
    try {
      this.publish(items);
    } catch (error) {
      noteIgnored('publish the attention feed', error);
    }
  }
}

module.exports = { AttentionFeed, KEEP, LOOK_MS };
