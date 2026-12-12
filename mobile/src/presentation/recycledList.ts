// The switch between the chat's plain ScrollView transcript and the recycled one (FlashList): off at every launch, flipped from Settings › About › performance, so one build can be measured both ways.
import { useSyncExternalStore } from 'react';

/** What a measurement names: the transcript list is the plain ScrollView (`scrollview`) or the recycled list (`recycled`). */
export type ListKind = 'scrollview' | 'recycled';

let on = false;
const listeners = new Set<() => void>();

/** Whether the chat draws its transcript in the recycled list. Read when a chat opens; flipping it redraws open chats. */
export const recycledList = (): boolean => on;

/** Turns the recycled list on or off (the About switch); every open chat follows. */
export function setRecycledList(value: boolean): void {
  if (on === value) return;
  on = value;
  for (const listener of [...listeners]) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The flag as a hook: the screen redraws when the switch flips. */
export const useRecycledList = (): boolean => useSyncExternalStore(subscribe, recycledList);

/** The list a measurement was taken on, as the log and the PR name it. */
export const listKind = (): ListKind => (on ? 'recycled' : 'scrollview');
