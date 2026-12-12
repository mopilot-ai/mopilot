// Work that can wait for the push animation: reading the list again and a chat's rows from disk would take frames from the transition, so they run when the screen has appeared (or after a bound, should the system not say). Off until the app turns it on.
import { mark } from './launchTrace';

/** The longest anything waits for a screen that never says it appeared. */
export const TRANSITION_MAX_MS = 700;

let enabled = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let waiting: (() => void)[] = [];

export function enableTransitionDeferral(on = true) {
  enabled = on;
  if (!on) endTransition();
}

/** A screen is about to slide in. */
export function beginTransition() {
  if (!enabled) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(endTransition, TRANSITION_MAX_MS);
}

/** It has appeared: what waited runs, in the order it asked. */
export function endTransition() {
  if (!timer) return;
  clearTimeout(timer);
  timer = null;
  mark('transition-end');
  const run = waiting;
  waiting = [];
  for (const fn of run) fn();
}

/** Runs `fn` now, or when the screen sliding in has appeared; returns how to take it back. */
export function afterTransition(fn: () => void): () => void {
  if (!timer) {
    fn();
    return () => undefined;
  }
  waiting.push(fn);
  return () => {
    waiting = waiting.filter((other) => other !== fn);
  };
}
