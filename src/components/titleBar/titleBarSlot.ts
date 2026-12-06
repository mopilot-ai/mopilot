// The title band's page slot: while no chat's title is shown there, a page without one (the Bots page) puts its own bar in it.
import { useSyncExternalStore } from 'react';

let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();

/** The title bar's ref for its empty title: null when it shows a chat's title instead, or is gone. */
export function setTitleBarSlot(el: HTMLElement | null) {
  if (el === slot) return;
  slot = el;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const current = () => slot;

/** The element a page may portal its bar into, or null while the title band holds a chat's title. */
export const useTitleBarSlot = () => useSyncExternalStore(subscribe, current, current);
