// The palette's last eight searches, kept in localStorage: shown with nothing typed, each removable.
import { useSyncExternalStore } from 'react';

const KEY = 'mopilot.recentSearches';
export const RECENT_MAX = 8;
const NONE: readonly string[] = Object.freeze([]);

let list: readonly string[] | null = null;
const listeners = new Set<() => void>();

function load(): readonly string[] {
  if (list) return list;
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    list = Array.isArray(saved) ? saved.filter((q): q is string => typeof q === 'string' && !!q.trim()).slice(0, RECENT_MAX) : NONE;
  } catch (e) {
    // unreadable or blocked storage: start empty
    console.warn('Could not read the recent searches', e);
    list = NONE;
  }
  return list;
}

function put(next: readonly string[]) {
  list = next.length ? Object.freeze(next.slice(0, RECENT_MAX)) : NONE;
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch (e) {
    // the list still serves this window
    console.warn('Could not save the recent searches', e);
  }
  for (const l of listeners) l();
}

/** The searches, newest first. */
export const recentSearches = (): readonly string[] => load();

/** Remember a search the user acted on: an action search ('>') and a one-letter query say too little to recall. A repeat moves to the top. */
export function rememberSearch(query: string) {
  const q = query.trim();
  if (q.length < 2 || q.startsWith('>')) return;
  put([q, ...load().filter((x) => x.toLowerCase() !== q.toLowerCase())]);
}

export function forgetSearch(query: string) {
  put(load().filter((x) => x !== query));
}

export function useRecentSearches(): readonly string[] {
  return useSyncExternalStore((cb) => (listeners.add(cb), () => void listeners.delete(cb)), load);
}

/** Test seam: forget the loaded copy so the next read reads storage again. */
export function resetRecentSearches() {
  list = null;
}
