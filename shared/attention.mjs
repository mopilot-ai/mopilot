// What counts as a chat that needs the person, and the order the attention feed lists them in: read by main (electron/session/attentionFeed.cjs), the sidebar row state and the sidebar menu's Activity view item.
import { approvalRequest } from './approvalRequest.mjs';

/** Request methods that ask the person something, rather than for permission. */
export const ASK_METHODS = Object.freeze(['item/tool/requestUserInput', 'mcpServer/elicitation/request']);

/** How long the Mac must have had no input before a chat on screen counts as unwatched (Orca's desktop away threshold). */
export const AWAY_MS = 180_000;

/** The parts of a session patch that can change what the chat waits on the person for. */
export const NEED_KEYS = Object.freeze(['approvals', 'questions', 'chromeApproval', 'turn']);

/** What a chat's live session waits on the person for: a question, an approval, or nothing. @param {any} session @returns {'approval' | 'question' | null} */
export function needOf(session) {
  const approvals = Array.isArray(session?.approvals) ? session.approvals : [];
  // the card's own kind, as the window draws it: Claude Code raises a question as a permission request
  const asks = (/** @type {any} */ a) => !!a?.method && ASK_METHODS.includes(approvalRequest(a, null, null).method);
  if (approvals.some((a) => !asks(a)) || session?.chromeApproval) return 'approval';
  if (approvals.length || session?.questions?.some((q) => q?.status === 'pending')) return 'question';
  return null;
}

/** The kinds that wait on the person: an approval, a question, or a step handed to them (a sign-in). */
const NEEDS = new Set(['approval', 'question', 'handoff']);
const isNeed = (/** @type {{ kind: string }} */ i) => NEEDS.has(i.kind);

/** Waiting chats first, then what happened while away; newest first within each. @template {{ kind: string, at: number, chatId: string }} T @param {T[]} items @returns {T[]} */
export function sortAttention(items) {
  return [...items].sort((a, b) => Number(isNeed(b)) - Number(isNeed(a)) || b.at - a.at || a.chatId.localeCompare(b.chatId));
}
