// Chats whose message carrying a held harness switch is on its way: the switch chip says "Moving to <harness>" until main has moved the chat.
import { useSyncExternalStore } from 'react';
import type { PendingSwitch } from '../harness/types';

type HarnessId = PendingSwitch['harness'];

/** Each send in flight is its own entry (one per send, not per chat or harness), so the first of two answers does not clear the chip of the second. */
const moving = new Map<string, Map<symbol, HarnessId>>();
const watchers = new Set<() => void>();
const changed = () => watchers.forEach((w) => w());

/** The send of `chatId` carries a switch to `harness`; returns the call that says this send is over (sent, refused or failed). */
export function markMovingSend(chatId: string, harness: HarnessId): () => void {
  const send = Symbol('send');
  const sends = moving.get(chatId) ?? new Map<symbol, HarnessId>();
  moving.set(chatId, sends);
  sends.set(send, harness);
  changed();
  return () => {
    if (!sends.delete(send)) return;
    if (!sends.size && moving.get(chatId) === sends) moving.delete(chatId);
    changed();
  };
}

/** The harness a chat's message in flight moves it to, or undefined. */
export const movingNow = (chatId: string | null): HarnessId | undefined =>
  chatId ? [...(moving.get(chatId)?.values() ?? [])].pop() : undefined;

export function useMovingSend(chatId: string | null): HarnessId | undefined {
  return useSyncExternalStore(
    (fn) => (watchers.add(fn), () => void watchers.delete(fn)),
    () => movingNow(chatId),
  );
}
