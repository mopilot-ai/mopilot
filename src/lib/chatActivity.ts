// A chat's last activity and creation time, which order the sidebar's chats and projects on every harness.
import { sessionMentions } from '../../shared/sessionMentions.mjs';
import { tabMentions } from '../../shared/tabMentions.mjs';

export interface Active {
  updatedAt: number;
  recencyAt?: number | null;
  /** The last turn edge this window saw (`touched`); once set, it alone places the chat. */
  turnEdgeAt?: number | null;
}

/** The later of the harness's own last write (the agent's output included) and the last activity this app saw. */
const writtenAt = (t: Active) => Math.max(t.updatedAt, t.recencyAt ?? 0);

/**
 * The time that places a chat, in Unix seconds, as Claude Code's lastTurnEdgeAt ?? lastActivityAt: the last turn
 * edge seen here, else the last write. Output between edges, and opening, renaming or pinning a chat, move nothing.
 */
export const activityAt = (t: Active) => t.turnEdgeAt ?? writtenAt(t);

/** Newest activity first. */
export const byActivity = (a: Active, b: Active) => activityAt(b) - activityAt(a);

export interface Created {
  id: string;
  createdAt: number;
}

/**
 * Newest created first, as Claude Code's "Date created": a chat keeps its place while its agent works. A
 * same-second tie goes to the greater id: Codex ids are time-ordered and every id is stable, so activity or a
 * reload cannot flip the pair; a chat made this second still leads.
 */
export const byCreated = (a: Created, b: Created) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/** How the sidebar orders chats: by last activity, by date created, or by the user's drag order. */
export type ChatSort = 'updated' | 'created' | 'manual';

// The last write advances at message and tool-result boundaries without rebuilding the sidebar for each text delta.
const OUTPUT = new Set(['item/started', 'item/completed']);

export const isChatOutput = (method: string, itemType?: string) => OUTPUT.has(method) && !!itemType && itemType !== 'statusNote';

/** A rewind can move Claude's resume point without writing a new native transcript message. */
export function withChatRewinds<T extends Active>(threads: Record<string, T>, rewoundAt?: Record<string, number>): Record<string, T> {
  let result = threads;
  for (const [id, at] of Object.entries(rewoundAt ?? {})) {
    const thread = Object.hasOwn(threads, id) ? threads[id] : undefined;
    if (!thread || at <= writtenAt(thread)) continue;
    if (result === threads) result = { ...threads };
    result[id] = { ...thread, recencyAt: at };
  }
  return result;
}

type Cards = { id: number | string }[];

/** Of the chats whose cards changed, those that raised one since the last state; cards found on joining are not raised. */
export const withRaisedCard = (changed: string[], before: Record<string, Cards>, now: Record<string, { approvals: Cards }>) =>
  changed.filter((id) => {
    const had = before[id];
    return had && now[id].approvals.some((a) => !had.some((b) => b.id === a.id));
  });

interface Touchable extends Active {
  preview: string;
  ephemeral?: boolean;
}

/** A message as a chat's title shows it until the chat has one: a chat or a browser tab it refers to by its title, not its token. */
const withRefTitles = (text: string) =>
  [...sessionMentions(text), ...tabMentions(text)]
    .sort((a, b) => b.start - a.start)
    .reduce((out, m) => out.slice(0, m.start) + m.title + out.slice(m.end), text);

/**
 * The store change for activity in a chat at `now`. A turn edge moves the chat: a turn starting (the user's send,
 * a queued or scheduled one, another app's) or ending, and an approval or question raised. Live output, an
 * answered card and a rewind only record the write (Claude Code's lastActivityAt) and hold the chat's place. A
 * starting turn also puts the chat first in the list and gives it a preview, except a side chat, which never
 * joins the sidebar.
 */
export function touched<T extends Touchable>(
  s: { threads: Record<string, T>; threadOrder: string[] },
  chatId: string,
  now: number,
  started?: { text: string },
  edge = !!started,
) {
  const t = s.threads[chatId];
  let threads = s.threads;
  if (t) {
    const at = Math.max(now, writtenAt(t) || 0);
    const turnEdgeAt = edge ? Math.max(at, t.turnEdgeAt ?? 0) : activityAt(t);
    const preview = started && { preview: t.preview || withRefTitles(started.text) };
    threads = { ...s.threads, [chatId]: { ...t, updatedAt: at, recencyAt: at, turnEdgeAt, ...preview } };
  }
  if (!started) return t ? { threads } : {};
  return { threads, threadOrder: t?.ephemeral ? s.threadOrder : [chatId, ...s.threadOrder.filter((x) => x !== chatId)] };
}
