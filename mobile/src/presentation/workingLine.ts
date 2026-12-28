// What the line under a working turn says ("Thinking", what the agent thinks about, how long), what ends the transcript, and the last turn's words for copy and retry.
import type { Data, Row } from './thread';

/** After this long the line under the turn, and the line of a running step, say how long it has been. */
export const SAY_TIME_MS = 10_000;
/** A reply that has not grown for this long is no longer being written: the agent thinks, or writes something the chat does not show yet. */
export const PAUSED_MS = 2_000;

/** "24s", "1m 20s", "1h 2m"; null under a second. */
export function shortDuration(milliseconds: number): string | null {
  const total = Math.floor(milliseconds / 1000);
  if (total < 1) return null;
  if (total < 60) return `${total}s`;
  if (total < 3600) return `${Math.floor(total / 60)}m ${total % 60}s`;
  return `${Math.floor(total / 3600)}h ${Math.floor((total % 3600) / 60)}m`;
}

/** What ends the transcript: your message, a step (and whether it still runs), a reply, or nothing yet. */
export type Tail = { type: 'you' } | { type: 'step'; running: boolean } | { type: 'reply' } | { type: 'none' };

const isYou = (row: Row) => row.role === 'user' || row.role === 'liveUser';

/** What ends the transcript, for the line under the turn. */
export function tailOf(rows: readonly Row[]): Tail {
  const last = rows.at(-1);
  if (!last) return { type: 'none' };
  if (isYou(last)) return { type: 'you' };
  if (last.role === 'assistant' || last.role === 'preview') return { type: 'reply' };
  if (last.role === 'step' || last.role === 'live') return { type: 'step', running: last.state === 'running' };
  return { type: 'none' };
}

const THINKING = 'Thinking';
/** The longest heading shown in place of "Thinking"; a longer one is prose, not a heading. */
const MOST_ABOUT = 60;

/** What the agent does under a turn that shows nothing new: the last heading of its thinking ("Reading the tests"), a compaction, else "Thinking". */
export function thinkingWords(items: readonly Data[] | undefined): string {
  const last = items?.at(-1);
  if (last?.type === 'contextCompaction') return 'Compacting the chat';
  if (last?.type !== 'reasoning' || !Array.isArray(last.summary)) return THINKING;
  const headings = [...last.summary.join('\n').matchAll(/^\*\*([^*\n]+)\*\*/gm)];
  const about = headings.at(-1)?.[1].trim();
  return about && about.length <= MOST_ABOUT ? about : THINKING;
}

/** The last turn: your message that began it (`asSent`: as its agent got it, where that is more), and its reply (every reply row after it, joined), for retry and copy. */
export function lastTurn(rows: readonly Row[]): { you: string | null; asSent?: string; cut?: true; reply: string | null } {
  let start = -1;
  rows.forEach((row, i) => {
    if (isYou(row)) start = i;
  });
  const reply = rows
    .slice(start + 1)
    .filter((row) => row.role === 'assistant' || row.role === 'preview')
    .map((row) => row.text)
    .filter((text) => text.trim())
    .join('\n\n');
  const mine = rows[start];
  // a retry sends words alone, so a message with pictures cannot go again from here
  const pictured = !!(mine?.images || mine?.pictures?.length || mine?.hostPictures);
  const cut = { cut: true as const };
  const whole = pictured ? cut : mine?.asSent ? { asSent: mine.asSent } : mine?.quoted?.length ? cut : {};
  return { you: mine?.text.trim() ? mine.text : null, ...whole, reply: reply || null };
}
