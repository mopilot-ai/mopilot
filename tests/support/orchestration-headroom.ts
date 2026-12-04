// What the headroom hold's tests share (tests/orchestrationHeadroom*.test.ts): the watch's timers run by hand, readings, and an orchestration whose usage a test sets.
import { afterEach } from 'node:test';
import { createRequire } from 'node:module';
import { orchestration, SESSION_BACKGROUND as BACKGROUND } from './orchestration-harness.ts';

const require = createRequire(import.meta.url);
const { RECHECK_MS } = require('../../electron/session/orchestration/headroom.cjs');
const { installClock, clock } = require('../../electron/platform/ports/clock.cjs');

let restore: (() => void) | null = null;
afterEach(() => (restore?.(), (restore = null)));

/** Timers the headroom watch arms, run by hand. */
export function fakeTimers(now: () => number = () => 1000) {
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  const timers: { fn: () => unknown; ms: number; unref: number }[] = [];
  const previous = installClock({
    ...clock,
    now,
    setTimeout: (fn: () => unknown, ms: number) => {
      // only the watch's timers: a worktree session's git facts arm timers of their own
      if (ms !== RECHECK_MS) return real.setTimeout(fn, ms);
      const t = { fn, ms, unref: 0 };
      timers.push(t);
      return { unref: () => void t.unref++ };
    },
    clearTimeout: (t: any) => real.clearTimeout(t),
  });
  restore = () => void installClock(previous);
  return timers;
}

export const low = { limited: false, payPerUse: null, fraction: 0.04, units: 0.04 };
export const full = { limited: false, payPerUse: null, fraction: 0.8, units: 0.8 };
export const out = { limited: true, payPerUse: null, fraction: 0, units: 0 };

export function held(state: { cap: any; reset?: number | null; on?: boolean; refresh?: (k: string[]) => Promise<void> }, over: any = {}) {
  const h = orchestration({
    ...over,
    deps: {
      headroomHold: () => state.on !== false,
      quota: () => state.cap,
      quotaReset: () => state.reset ?? null,
      refreshUsage: state.refresh,
    },
  });
  h.userTurn();
  const start = (title: string, extra: object = {}) =>
    h.orch.start('top', { background: BACKGROUND, title, prompt: `do ${title}`, ...extra });
  const sentTo = (id: string) => h.log.filter((l: any) => l[0] === 'send' && l[1] === id);
  return { ...h, start, sentTo };
}
