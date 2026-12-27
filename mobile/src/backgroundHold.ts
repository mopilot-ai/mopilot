// Keeps the phone running a little after the person leaves the app while a send is in flight: one shared iOS background task, ended once, reported when it expires, and a no-op where there is no native module.
/** The longest a hold lasts, because the relay link is parked after that anyway (iOS gives about 30 s, often less). */
export const HOLD_LIMIT_MS = 25_000;

/** Why a hold ended without being released: iOS took the time back (`system`) or this hold reached its own limit (`limit`). */
export type ExpiredWhy = 'system' | 'limit';

/** What the caller has in flight: asked once, at the start, so no task is begun for nothing; told if the time runs out. */
export type Work = { inFlight(): boolean; expired(why: ExpiredWhy): void };

type Native = {
  begin(reason: string): number;
  end(token: number): void;
  addListener(event: 'onExpired', listener: (e: { why: string; token: number }) => void): { remove(): void };
};

/** Where the native module and the clock come from; a test puts its own here. */
export const backgroundHold: { load: () => Native | null; setTimer: (fn: () => void, ms: number) => () => void } = {
  load: () => require('expo').requireOptionalNativeModule('MoPilotBackground'),
  setTimer: (fn, ms) => {
    const id = setTimeout(fn, ms);
    return () => clearTimeout(id);
  },
};

type Holder = { work: Work };
type Task = { native: Native; token: number; holders: Set<Holder>; stopTimer: () => void; subscription: { remove(): void } };

/** The one native task all holds share, and the clock it started on: a later hold does not get a fresh 25 seconds. */
let task: Task | null = null;

/** A release that does nothing, for a hold that never started. */
const nothing = () => undefined;

/** Runs what talks to native or to the caller so that nothing it does can reach the send. */
function quiet(fn: () => void) {
  try {
    fn();
  } catch {
    // a hold is a best effort: a failure in it never reaches the send
  }
}

/** Forgets the task (always the current one: an expired task has no holders left to release it): its clock, its listener and the shared slot. */
function stop(t: Task) {
  task = null;
  quiet(t.stopTimer);
  quiet(() => t.subscription.remove());
}

/** The time ran out (iOS or the limit): the task is over, so every holder is told once and the later releases do nothing. */
function expire(t: Task, why: ExpiredWhy, endNative: boolean) {
  if (task !== t) return;
  stop(t);
  if (endNative) quiet(() => t.native.end(t.token));
  for (const holder of t.holders) quiet(() => holder.work.expired(why));
  t.holders.clear();
}

/** Starts a hold for `work` and returns its release. Nothing is begun unless `work.inFlight()` is true, and nothing throws: with no module, or a failing one, the hold is simply not there. */
export function hold(reason: string, work: Work): () => void {
  try {
    if (!work.inFlight()) return nothing;
    const holder: Holder = { work };
    if (!task) {
      const native = backgroundHold.load();
      if (!native) return nothing;
      const started = start(native, reason);
      if (!started) return nothing;
      task = started;
    }
    const t = task;
    t.holders.add(holder);
    return () => {
      // a release after the task expired finds its holder gone, and one made twice finds it gone the second time
      if (!t.holders.delete(holder) || t.holders.size > 0) return;
      stop(t);
      quiet(() => t.native.end(t.token));
    };
  } catch {
    return nothing;
  }
}

/** Begins the native task with its listener and watchdog; null when the module cannot, with nothing left running. */
function start(native: Native, reason: string): Task | null {
  let current: Task | null = null;
  let subscription: { remove(): void };
  try {
    // listening first: an expiry cannot arrive between the begin and the listener
    subscription = native.addListener('onExpired', (e) => {
      if (current && e.token === current.token) expire(current, e.why === 'system' ? 'system' : 'limit', false);
    });
  } catch {
    return null;
  }
  let token: unknown;
  try {
    token = native.begin(reason);
  } catch {
    token = null;
  }
  if (typeof token !== 'number') {
    quiet(() => subscription.remove());
    return null;
  }
  const t: Task = { native, token, holders: new Set(), stopTimer: nothing, subscription };
  current = t;
  t.stopTimer = backgroundHold.setTimer(() => expire(t, 'limit', true), HOLD_LIMIT_MS);
  return t;
}
