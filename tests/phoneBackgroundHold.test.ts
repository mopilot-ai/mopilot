// The phone's background hold (W12): one native task kept only while a send is really in flight, shared, ended once, and reporting expiry, with a fake native module and a fake clock.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import '../tests/support/phone/register.ts';
const holdPath = '../mobile/src/backgroundHold.ts';
const { hold, backgroundHold, HOLD_LIMIT_MS } = await import(holdPath);

type Listener = (e: { why: string; token: number }) => void;
const original = { load: backgroundHold.load, setTimer: backgroundHold.setTimer };

/** A native module that counts what it is asked and lets the test play iOS (its own 25 s timer is the test's `expireNative`). */
function fakeNative() {
  const calls: string[] = [];
  const listeners = new Set<Listener>();
  let next = 0;
  return {
    calls,
    listeners,
    begin(reason: string) {
      calls.push(`begin:${reason}`);
      return ++next;
    },
    end(token: number) {
      calls.push(`end:${token}`);
    },
    addListener(_event: 'onExpired', listener: Listener) {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
    expireNative(why: string, token: number) {
      for (const l of [...listeners]) l({ why, token });
    },
  };
}

/** A clock the test moves by hand; `advance(ms)` runs the timers that come due, in order. */
function fakeClock() {
  let now = 0;
  const timers: { at: number; fn: () => void; live: boolean }[] = [];
  backgroundHold.setTimer = (fn: () => void, ms: number) => {
    const t = { at: now + ms, fn, live: true };
    timers.push(t);
    return () => {
      t.live = false;
    };
  };
  return {
    live: () => timers.filter((t) => t.live).length,
    advance(ms: number) {
      const to = now + ms;
      for (;;) {
        const due = timers.filter((t) => t.live && t.at <= to).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        now = due.at;
        due.live = false;
        due.fn();
      }
      now = to;
    },
  };
}

function work(inFlight = true) {
  const w = { inFlight: () => inFlight, expired: [] as string[], set: (v: boolean) => (inFlight = v) };
  return Object.assign(w, { api: { inFlight: () => inFlight, expired: (why: string) => w.expired.push(why) } });
}

afterEach(() => {
  backgroundHold.load = original.load;
  backgroundHold.setTimer = original.setTimer;
});

test('a send that finishes at 5 seconds ends the one task, once, and nothing is reported', () => {
  const native = fakeNative();
  backgroundHold.load = () => native;
  const clock = fakeClock();
  const w = work();
  const release = hold('send', w.api);
  clock.advance(5000);
  assert.deepEqual(native.calls, ['begin:send']);
  release();
  assert.deepEqual(native.calls, ['begin:send', 'end:1']);
  assert.equal(clock.live(), 0, 'the watchdog is gone');
  assert.equal(native.listeners.size, 0, 'and so is the listener');
  assert.deepEqual(w.expired, []);
});

test('a send still going at 15 seconds is still held, and ending it then ends the task', () => {
  const native = fakeNative();
  backgroundHold.load = () => native;
  const clock = fakeClock();
  const w = work();
  const release = hold('send', w.api);
  clock.advance(15000);
  assert.deepEqual(native.calls, ['begin:send']);
  assert.deepEqual(w.expired, []);
  release();
  assert.deepEqual(native.calls, ['begin:send', 'end:1']);
});

test('a send that outlasts the limit is let go at 25 seconds by the watchdog and the caller is told once, at 29 seconds still told only once', () => {
  const native = fakeNative();
  backgroundHold.load = () => native;
  const clock = fakeClock();
  const w = work();
  const release = hold('send', w.api);
  clock.advance(HOLD_LIMIT_MS - 1);
  assert.deepEqual(w.expired, []);
  clock.advance(1);
  assert.deepEqual(w.expired, ['limit']);
  assert.deepEqual(native.calls, ['begin:send', 'end:1']);
  // the native timer's own event, a moment later, is the same expiry: not told again
  native.expireNative('limit', 1);
  clock.advance(4000);
  assert.deepEqual(w.expired, ['limit']);
  release();
  assert.deepEqual(native.calls, ['begin:send', 'end:1'], 'a release after the expiry ends nothing again');
});

test('iOS taking the time back early reports "system" to the caller and the later release is harmless', () => {
  const native = fakeNative();
  backgroundHold.load = () => native;
  const clock = fakeClock();
  const w = work();
  const release = hold('send', w.api);
  clock.advance(3000);
  native.expireNative('system', 1);
  assert.deepEqual(w.expired, ['system']);
  assert.equal(clock.live(), 0);
  assert.equal(native.listeners.size, 0);
  release();
  assert.deepEqual(native.calls, ['begin:send'], 'iOS ended the task itself: JS does not end it again');
});

test('the native timer reaching its own limit is reported as "limit"', () => {
  const native = fakeNative();
  backgroundHold.load = () => native;
  fakeClock();
  const w = work();
  hold('send', w.api);
  native.expireNative('limit', 1);
  assert.deepEqual(w.expired, ['limit']);
  assert.deepEqual(native.calls, ['begin:send'], 'the native side ended its own task');
});

test('an expiry of an earlier task, delivered late, does not touch a newer hold', () => {
  const native = fakeNative();
  backgroundHold.load = () => native;
  fakeClock();
  const first = hold('send', work().api);
  first();
  const w = work();
  hold('send', w.api);
  native.expireNative('system', 1);
  assert.deepEqual(w.expired, [], 'token 1 is not token 2');
  native.expireNative('system', 2);
  assert.deepEqual(w.expired, ['system']);
});

test('two holds share one native task, which ends with the last release', () => {
  const native = fakeNative();
  backgroundHold.load = () => native;
  const clock = fakeClock();
  const a = work();
  const b = work();
  const releaseA = hold('send', a.api);
  clock.advance(10000);
  const releaseB = hold('outbox', b.api);
  assert.deepEqual(native.calls, ['begin:send'], 'one task');
  releaseA();
  assert.deepEqual(native.calls, ['begin:send'], 'still held for the other');
  releaseB();
  assert.deepEqual(native.calls, ['begin:send', 'end:1']);
  // the second shared the first's clock: it did not get a fresh 25 seconds
  const c = work();
  const d = work();
  hold('send', c.api);
  clock.advance(10000);
  hold('send', d.api);
  clock.advance(15000);
  assert.deepEqual([c.expired, d.expired], [['limit'], ['limit']]);
});

test('with nothing in flight no task is started', () => {
  const native = fakeNative();
  backgroundHold.load = () => native;
  fakeClock();
  const release = hold('send', work(false).api);
  release();
  assert.deepEqual(native.calls, []);
});

test('a build with no module (Android, tests, an older build) holds nothing and never throws', () => {
  backgroundHold.load = () => null;
  const w = work();
  const release = hold('send', w.api);
  release();
  release();
  assert.deepEqual(w.expired, []);
  backgroundHold.load = () => {
    throw new Error('no such module');
  };
  hold('send', w.api)();
});

test('a module that fails is a hold that never started, and nothing reaches the caller', () => {
  const native = fakeNative();
  fakeClock();
  const w = work();
  const boom = (m: string) => () => {
    throw new Error(m);
  };
  backgroundHold.load = () => ({ ...native, begin: boom('begin') });
  hold('send', w.api)();
  backgroundHold.load = () => ({ ...native, begin: () => 'not a token' });
  hold('send', w.api)();
  assert.equal(native.listeners.size, 0, 'the listener of a task that did not begin is removed');
  backgroundHold.load = () => ({ ...native, addListener: boom('listen') });
  hold('send', w.api)();
  assert.deepEqual(native.calls, [], 'nothing was begun');
  backgroundHold.load = () => boom('load')() as never;
  hold('send', w.api)();
  hold('send', { inFlight: boom('work') as never, expired: () => undefined })();
  assert.deepEqual(w.expired, []);
});

test('a module or a caller that throws while the hold ends does not reach the send', () => {
  const native = fakeNative();
  const clock = fakeClock();
  const boom = () => {
    throw new Error('boom');
  };
  const failingEnd = (token: number) => {
    native.end(token);
    boom();
  };
  const failingListener = (e: 'onExpired', l: never) => ({ ...native.addListener(e, l), remove: boom });
  backgroundHold.load = () => ({ ...native, end: failingEnd, addListener: failingListener });
  hold('send', { inFlight: () => true, expired: boom })();
  assert.deepEqual(native.calls, ['begin:send', 'end:1'], 'end was tried and its failure kept');
  // the same through the watchdog, with a failing clock-stop and a failing caller beside a good one
  const real = backgroundHold.setTimer;
  backgroundHold.setTimer = (fn: () => void, ms: number) => {
    real(fn, ms);
    return boom;
  };
  const w = work();
  hold('send', { inFlight: () => true, expired: boom });
  hold('send', w.api);
  clock.advance(HOLD_LIMIT_MS);
  assert.deepEqual(w.expired, ['limit'], 'the other holder was still told');
  assert.deepEqual(native.calls.slice(2), ['begin:send', 'end:2']);
  // a clock that cannot be stopped fires after the release: the finished task is not expired again
  const late = work();
  hold('send', late.api)();
  clock.advance(HOLD_LIMIT_MS);
  assert.deepEqual(late.expired, []);
  assert.deepEqual(native.calls.slice(4), ['begin:send', 'end:3']);
});

test('an event that arrives before the begin has returned names no task yet and is ignored', () => {
  const native = fakeNative();
  fakeClock();
  backgroundHold.load = () => ({
    ...native,
    begin: (reason: string) => {
      native.expireNative('system', 1);
      return native.begin(reason);
    },
  });
  const w = work();
  const release = hold('send', w.api);
  assert.deepEqual(w.expired, []);
  release();
});

test('releasing twice ends the task once', () => {
  const native = fakeNative();
  backgroundHold.load = () => native;
  fakeClock();
  const release = hold('send', work().api);
  release();
  release();
  assert.deepEqual(native.calls, ['begin:send', 'end:1']);
});

test('the real clock fires a timer and can cancel one, and the real lookup, with no native module in the test runner, holds nothing without throwing', async () => {
  let fired = 0;
  await new Promise<void>((done) =>
    original.setTimer(() => {
      fired += 1;
      done();
    }, 1),
  );
  original.setTimer(() => {
    fired += 100;
  }, 5)();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(fired, 1, 'the cancelled one never fired');
  backgroundHold.load = original.load;
  const w = work();
  hold('send', w.api)();
  assert.deepEqual(w.expired, []);
});
