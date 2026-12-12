// A goal that ends while it was running leaves a line in its chat (achieved, impossible, stopped, paused at a limit), kept
// as a chat note so it survives a reload. Main sees every goal change, with or without a window: the session patches
// (Claude Code's adapter, a window's Codex report) and Codex's own goal messages. One goal per chat is followed, so the
// line is written once. Its per-chat `turns` map (lastTurnOf) is also the one place main cheaply knows a chat's last
// turn once activeTurn clears to null: electron/app/harnessTaps.cjs exposes it for other late notes (a routine's
// result, momoRoutineCardNote.cjs) that would otherwise carry no turn id and force a whole-history read to place.
const { goalOutcomeText } = require('../../shared/goalOutcome.mjs');

class GoalOutcomeNotes {
  /**
   * @param {{ chats: { record(id: string): any, patchMeta(id: string, patch: object): boolean },
   *   changed(chatId: string): void, now?: () => number }} o
   */
  constructor(o) {
    this.o = o;
    this.now = o.now ?? Date.now;
    /** @type {Map<string, any>} per chat, the goal the last patch left */
    this.goals = new Map();
    /** @type {Map<string, string>} per chat, the turn that ran last: the note follows it */
    this.turns = new Map();
  }

  /**
   * A session patch main published.
   * @param {string} chatId @param {Record<string, any>} patch the keys that changed
   */
  observe(chatId, patch) {
    if (!chatId || !patch) return;
    if (typeof patch.activeTurn?.id === 'string') this.turns.set(chatId, patch.activeTurn.id);
    if (!('goal' in patch)) return;
    const prev = this.goals.get(chatId);
    const next = patch.goal ?? null;
    this.goals.set(chatId, next);
    const text = goalOutcomeText(prev, next);
    if (text) this.write(chatId, next, text);
  }

  /** The chat's last known turn id, or null when none ran yet: for a note written after activeTurn is already gone. */
  lastTurnOf(/** @type {string} */ chatId) {
    return this.turns.get(chatId) ?? null;
  }

  /**
   * An app-server message: its goal reports, which reach main with no window open.
   * @param {{ method?: string, params?: any }} msg @param {(threadId: string) => string} chatOf
   */
  codexMessage(msg, chatOf) {
    const p = msg?.params;
    if (!p?.threadId) return;
    if (msg.method === 'thread/goal/updated') this.observe(chatOf(p.threadId), { goal: p.goal ?? null });
    else if (msg.method === 'thread/goal/cleared') this.observe(chatOf(p.threadId), { goal: null });
  }

  write(chatId, goal, text) {
    const record = this.o.chats.record(chatId);
    if (!record) return;
    const notes = record.meta?.notes ?? [];
    const id = `goal-${goal.createdAt}-${goal.updatedAt}-${goal.status}`;
    if (notes.some((/** @type {any} */ n) => n.id === id)) return;
    const turnId = this.turns.get(chatId) ?? null;
    // with the turn it ended after, the note stays there when later turns come; with none, the latest turn shows it
    const note = { id, kind: 'goal', text, turnId, turn: Number.MAX_SAFE_INTEGER, at: this.now() };
    if (this.o.chats.patchMeta(chatId, { notes: [...notes, note] })) this.o.changed(chatId);
  }
}

module.exports = { GoalOutcomeNotes };
