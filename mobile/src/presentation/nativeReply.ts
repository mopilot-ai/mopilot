// The switch between the chat's JS-drawn replies (`today`) and replies drawn by one native Fabric markdown view each (`native`): off at every launch, flipped from Settings › About › performance, so one build can be measured both ways.
import { useSyncExternalStore } from 'react';

/** What a measurement names: the reply is drawn by React Native text (`today`) or by the native markdown view (`native`). */
export type ReplyRenderer = 'today' | 'native';

let on = false;
const listeners = new Set<() => void>();

/** Whether replies are drawn by the native markdown view. Read when a reply mounts; flipping it redraws open chats. */
export const nativeReply = (): boolean => on;

/** Turns the native reply renderer on or off (the About switch); every open chat follows. */
export function setNativeReply(value: boolean): void {
  if (on === value) return;
  on = value;
  for (const listener of [...listeners]) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The flag as a hook: replies redraw when the switch flips. */
export const useNativeReply = (): boolean => useSyncExternalStore(subscribe, nativeReply);

/** The renderer a measurement was taken on, as the log names it. */
export const replyRenderer = (): ReplyRenderer => (on ? 'native' : 'today');
