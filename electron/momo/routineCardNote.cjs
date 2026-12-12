// The note a MoMo routine's result is, behind the `momo.routineCards` flag (#6243): the same shape its nudges use
// (shared/chatNotes.mjs, electron/app/momoNudges.cjs nudgeNote), so it travels, persists and renders the same way.
const { prefixUnits } = require('../../shared/textPrefix.mjs');

/** A safe id fragment from a routine's name: lower-case words joined by hyphens, never empty. */
function slugOf(/** @type {string} */ name) {
  const s = String(name ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return s || 'routine';
}

/** How long a routine's own text stays in `meta.notes` (the card's body): long past anything a routine would write. */
const NOTE_TEXT_MAX = 4_000;

/** `s`, cut to at most `max` UTF-16 units (surrogate pairs kept whole), with a trailing ellipsis once it is. */
function clip(/** @type {string} */ s, /** @type {number} */ max) {
  return s.length > max ? `${prefixUnits(s, max - 1)}…` : s;
}

/**
 * The note a routine's run leaves in MoMo's main chat: its paragraph (completed) or why it didn't finish, and the
 * routine's name and outcome for the card.
 * @param {{ name: string, completed: boolean, text: string, at: number, turnId?: string | null, chatId?: string | null, reason?: string | null }} r
 */
function routineNote({ name, completed, text, at, turnId = null, chatId = null, reason = null }) {
  return {
    // at alone can collide (two routines reported in the same millisecond): a random suffix keeps the id unique
    id: `routine-${at}-${slugOf(name)}-${Math.random().toString(36).slice(2, 8)}`,
    kind: 'routine',
    text: clip(String(text ?? ''), NOTE_TEXT_MAX),
    // the chat's own last turn (electron/session/goalOutcomeNotes.cjs lastTurnOf, read live by the caller): activeTurn
    // itself has already cleared to null by the time a run's result is told, but that tracker keeps the last id seen.
    // With one (almost always, once the chat has had any turn) the note places cheaply, same as any other; null only
    // for a main chat with no turn yet, when it goes after the latest shown turn like a nudge's note always did.
    turnId,
    turn: Number.MAX_SAFE_INTEGER,
    at,
    // chatId: the run's own chat, to open (null when it never had one: blocked before it started, or failed to start);
    // reason: 'blocked' is the only one Open Sources answers (routines.cjs blockedText) — never shown for any other.
    routine: { name, completed, chatId, reason },
  };
}

/** How long a routine's result stays in MoMo's turn context, and how many do (as a nudge's recentNudges). */
const RECENT_MS = 3 * 86_400_000;
const RECENT_MAX = 5;
/** Per line, in the model's context: a routine's own text can be the whole NOTE_TEXT_MAX; the model gets far less. */
const CONTEXT_NOTE_MAX = 600;
/** Across every line this gives back at once: well under RECENT_MAX * CONTEXT_NOTE_MAX, so 5 long results stay cheap. */
const CONTEXT_TOTAL_MAX = 2_000;

/**
 * The routine results MoMo showed in a chat lately, one line each for its turn context (contract/context.cjs): when,
 * the routine's name and whether it finished, and what it said (clipped to CONTEXT_NOTE_MAX), newest last. Within
 * CONTEXT_TOTAL_MAX overall: the newest lines are kept whole-ish and an older one is dropped first, never the reverse.
 * @param {unknown} notes the chat's meta.notes @param {number} now
 */
function recentRoutineResults(notes, now) {
  const lines = (Array.isArray(notes) ? notes : [])
    .filter((/** @type {any} */ n) => n?.kind === 'routine' && n.routine && typeof n.at === 'number' && n.at > now - RECENT_MS)
    .slice(-RECENT_MAX)
    .map(
      (/** @type {any} */ n) =>
        `- ${new Date(n.at).toISOString().slice(0, 16).replace('T', ' ')} UTC, ${JSON.stringify(String(n.routine.name))} ${n.routine.completed ? 'finished' : "didn't finish"}: ${JSON.stringify(clip(String(n.text), CONTEXT_NOTE_MAX))}`,
    );
  const kept = [];
  let total = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (total + lines[i].length > CONTEXT_TOTAL_MAX && kept.length) break;
    kept.unshift(lines[i]);
    total += lines[i].length;
  }
  return kept;
}

/**
 * Appends a routine's note to a chat's `meta.notes`, tells every window, and raises the same "MoMo needs you" a
 * nudge's note does (unread, and pushed by the user's notification setting). False for a chat that's gone.
 * @param {{ chats: any, broadcastAll: (event: string, p: object) => void, needsYou: (p: { kind: 'chat', chatId: string }) => void }} o
 * @param {string} chatId @param {object} note
 */
function writeRoutineNote({ chats, broadcastAll, needsYou }, chatId, note) {
  const rec = chats.record(chatId);
  // patchMeta-changes: the note's own id is new, so the notes always change
  if (!rec || !chats.patchMeta(chatId, { notes: [...(rec.meta?.notes ?? []), note] })) return false;
  broadcastAll('chats:changed', { id: chatId, chat: chats.get(chatId) });
  needsYou({ kind: 'chat', chatId });
  return true;
}

module.exports = {
  routineNote,
  writeRoutineNote,
  slugOf,
  recentRoutineResults,
  RECENT_MS,
  RECENT_MAX,
  CONTEXT_NOTE_MAX,
  CONTEXT_TOTAL_MAX,
  NOTE_TEXT_MAX,
};
