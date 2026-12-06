// The feed of chats that need the person as this window holds it: main's list (window.native.attention), read once and followed, shared by the sidebar menu's Activity view item, the activity view and a notification's click.
import { useSyncExternalStore } from 'react';
import type { AttentionItem } from '../../shared/attention.mjs';
import { native } from './native';
import { ignoring } from './ignored';

const NONE: readonly AttentionItem[] = [];
let items = NONE;
let off: (() => void) | null = null;
const listeners = new Set<() => void>();

const take = (next: unknown) => {
  items = Array.isArray(next) ? (next as AttentionItem[]) : NONE;
  for (const l of listeners) l();
};

function follow() {
  const api = native.attention;
  if (off || !api) return;
  let told = false;
  off = api.onChanged((next) => {
    told = true;
    take(next);
  });
  // a change heard first is newer than the answer to this read
  api.list().then((first) => !told && take(first), ignoring('read the chats that need you'));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  follow();
  return () => listeners.delete(listener);
}

export const attentionNow = () => items;

/** Main's list as it is now, for a reader that came before anything followed it (a notification's click on a window just opened). */
export const readAttention = (): Promise<readonly AttentionItem[]> =>
  native.attention?.list().then(
    (list) => (Array.isArray(list) ? list : NONE),
    (error) => {
      ignoring('read the chats that need you')(error);
      return NONE;
    },
  ) ?? Promise.resolve(NONE);

export const useAttention = () => useSyncExternalStore(subscribe, attentionNow);

/** The person cleared the finished and failed entries. */
export function clearAttention() {
  native.attention?.dismiss().catch(ignoring('clear the chats that need you'));
}

/** Forgets what was read, so the next reader starts over (tests). */
export function resetAttention() {
  off?.();
  off = null;
  items = NONE;
  listeners.clear();
}
