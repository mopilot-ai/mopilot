// The last rows each chat showed, kept in memory so a chat whose computer goes away still shows what was there (cache-first, as in Cursor); forgetting a chat, a computer or the account forgets what its header last showed too.
import type { QuotedPart } from '../../../shared/quotedContext.mjs';
import { forgetKnown, forgetKnownPair } from '../remote/lastKnown';

/** `quoted`: what a message of yours quotes, so that a chat painted from here does not gain it when the computer answers. */
export type CachedRow = { key: string; role: string; text: string; quoted?: QuotedPart[] };
/** A row as it is kept. */
export const keptRow = ({ key, role, text, quoted }: CachedRow): CachedRow => ({ key, role, text, ...(quoted?.length ? { quoted } : {}) });
/** The lines a chat had changed when its rows were kept: the Changes chip under them, drawn again with them so the Mac's answer does not add it. */
export type SavedChanges = { files: number; added: number; removed: number };

/** How many chats and rows are kept: enough to reopen the recent ones, little enough to stay small. */
export const CACHE_CHATS = 20;
export const CACHE_ROWS = 60;

const cache = new Map<string, { rows: CachedRow[]; changes: SavedChanges | null; working: boolean }>();

/**
 * Keeps a chat's rows under `key` (the account, computer and chat, as drafts are keyed), the newest chats last and
 * only the last CACHE_ROWS rows; an empty list keeps what was there, so a chat reloading does not wipe it.
 */
export function rememberRows(key: string, rows: CachedRow[], changes: SavedChanges | null = null, working = false) {
  if (!rows.length) return;
  cache.delete(key);
  cache.set(key, { rows: rows.slice(-CACHE_ROWS), changes, working });
  if (cache.size > CACHE_CHATS) cache.delete(cache.keys().next().value!);
}

/** The rows last shown for `key`, or none. */
export const recentRows = (key: string): CachedRow[] => cache.get(key)?.rows ?? [];

/** The lines the chat had changed when its rows were kept, or null. */
export const recentChanges = (key: string): SavedChanges | null => cache.get(key)?.changes ?? null;

/** Whether a turn was running when the rows were kept, so they open with the working line and not a finished one (#5714). */
export const recentWorking = (key: string): boolean => cache.get(key)?.working ?? false;

/** Forgets every chat: an account leaving the phone takes its history with it. */
export function forgetRows() {
  cache.clear();
  forgetKnown();
}

/** Forgets one chat: it is gone from the computer. */
export function forgetRow(key: string) {
  cache.delete(key);
  forgetKnown(key);
}

/** The chat ids kept in memory under keys that start with `prefix` (an account and computer: `["u","p",`). */
export const recentChatIds = (prefix: string): string[] =>
  [...cache.keys()].filter((key) => key.startsWith(prefix)).map((key) => (JSON.parse(key) as string[])[2]);

/** Forgets every chat kept for one computer: it was removed from this phone. */
export function forgetPairRows(pairId: string) {
  for (const key of [...cache.keys()]) if ((JSON.parse(key) as string[])[1] === pairId) cache.delete(key);
  forgetKnownPair(pairId);
}
