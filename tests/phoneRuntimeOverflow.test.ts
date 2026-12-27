// A burst of relay frames past the phone's inbox cap is read in order, the rest comes again on one fresh socket, and the person sees nothing of it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig } from './support/phone/runtime-rig.ts';

const S = rig.state;
const shown = (runtime: any) => {
  const { phase, error, generation, selectedPair } = runtime.snapshot();
  return `${phase}|${error}|${generation}|${selectedPair}`;
};
const burst = (from: number, to: number, extra: object = {}) => {
  for (let i = from; i <= to; i++) rig.frame({ pair: 'p_first', ctr: i, ...extra });
};
const gate = () => {
  let release!: () => void;
  const open = new Promise<void>((resolve) => (release = resolve));
  return { open, release };
};

test('a backlog of a few thousand frames is applied in order without the phone leaving online or opening a socket', async () => {
  rig.reset();
  const runtime = await rig.online();
  const before = S.sockets;
  const seen: string[] = [];
  runtime.subscribe(() => seen.push(shown(runtime)));
  const door = gate();
  const handled: number[] = [];
  rig.session('p_first').receive = async (frame: any) => {
    await door.open;
    handled.push(frame.ctr);
  };
  burst(1, 3000);
  door.release();
  await rig.settle(10);
  assert.deepEqual(
    handled,
    Array.from({ length: 3000 }, (_, i) => i + 1),
  );
  assert.equal(S.sockets, before, 'catching up opened no socket');
  assert.deepEqual([...new Set(seen)], [], 'nothing visible changed while it caught up');
  runtime.disconnect();
});

test('a burst past the cap is read in order, the rest comes on one fresh socket, and the screens only read again in place', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const before = S.sockets;
  const relinks = runtime.snapshot().relinks ?? 0;
  const door = gate();
  const handled: number[] = [];
  rig.session('p_first').receive = async (frame: any) => {
    await door.open;
    handled.push(frame.ctr);
  };
  burst(1, 5450);
  assert.equal(runtime.snapshot().phase, 'online', 'a full inbox is not an error while it drains');
  const seen: string[] = [];
  runtime.subscribe(() => seen.push(shown(runtime)));
  door.release();
  await time.advance(200);
  assert.equal(S.sockets, before, 'no new socket until the queue is read');
  assert.deepEqual(S.drops, [{ code: 1000, reason: 'inbox overflow' }], 'the socket is let go of once, on purpose');
  await time.advance(2000);
  assert.equal(S.sockets - before, 1, 'one fresh socket for the rest');
  // the relay sends again, in order, what was never acknowledged
  burst(handled.length + 1, 5450);
  await time.advance(200);
  assert.deepEqual(
    handled,
    Array.from({ length: 5450 }, (_, i) => i + 1),
    'every frame once and in order',
  );
  assert.equal(S.sockets - before, 1);
  assert.deepEqual([...new Set(seen)], ['online|null|1|p_first'], 'only online, no error, the same generation, the same computer');
  assert.equal(runtime.snapshot().relinks, relinks + 1, 'what is shown is read again in place');
  runtime.disconnect();
});

test('a catch-up whose fresh socket cannot be opened is shown only once the relay has been missing for 3 seconds', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  rig.session('p_first').receive = async () => {};
  S.dial = 'fail';
  burst(1, 5100);
  await time.advance(2500);
  assert.equal(runtime.snapshot().phase, 'online', 'the dials fail in silence');
  assert.ok(S.sockets >= 2, 'it keeps trying');
  await time.advance(1000);
  assert.equal(runtime.snapshot().phase, 'offline');
  S.dial = 'open';
  await time.advance(30000, 500);
  assert.equal(runtime.snapshot().phase, 'online', 'and comes back by itself');
  assert.equal(runtime.snapshot().selectedPair, 'p_first');
  runtime.disconnect();
});

test('a backlog many times the cap is delivered once and in order, each fresh socket making progress', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const before = S.sockets;
  const handled: number[] = [];
  rig.session('p_first').receive = async (frame: any) => {
    handled.push(frame.ctr);
  };
  let rounds = 0;
  while (handled.length < 12000) {
    assert.ok(++rounds <= 6, 'recovery loops on a backlog larger than the cap');
    // the relay sends everything unacknowledged, in order, as fast as it can
    burst(handled.length + 1, 12000);
    await time.advance(2500, 500);
  }
  assert.deepEqual(
    handled,
    Array.from({ length: 12000 }, (_, i) => i + 1),
  );
  assert.equal(rounds, 3);
  assert.equal(S.sockets - before, 2, 'a fresh socket after each of the first two rounds, none after the last');
  assert.equal(runtime.snapshot().phase, 'online');
  runtime.disconnect();
});

test('overflows with no progress open sockets no faster than the link allows', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  rig.session('p_first').receive = async () => {};
  const openedAt: number[] = [];
  let seen = S.sockets;
  for (let ms = 0; ms <= 6000; ms += 100) {
    if (S.sockets !== seen) {
      seen = S.sockets;
      openedAt.push(ms);
    }
    if (S.socketOpen) burst(1, 5450);
    await time.advance(100, 50);
  }
  assert.ok(openedAt.length >= 1, `sockets opened at ${openedAt}`);
  assert.ok(openedAt[0] >= 900, 'not at once after the first overflow');
  for (let i = 1; i < openedAt.length; i++) assert.ok(openedAt[i] - openedAt[i - 1] >= 900, `sockets opened at ${openedAt}`);
  assert.ok(openedAt.length <= 5, `not at full speed: ${openedAt}`);
  assert.notEqual(runtime.snapshot().phase, 'error');
  assert.equal(runtime.snapshot().selectedPair, 'p_first');
  runtime.disconnect();
});

test('a frame that fails to process still ends the connection with an error', async () => {
  rig.reset();
  const runtime = await rig.online();
  rig.session('p_first').receive = async () => {
    throw new Error('receive failed');
  };
  rig.frame({ pair: 'p_first', ctr: 1 });
  await rig.settle();
  assert.equal(runtime.snapshot().phase, 'error');
  assert.match(runtime.snapshot().error ?? '', /receive failed/);
  assert.equal(S.closes > 0, true, 'the socket is let go of');
  runtime.disconnect();
});

test('a relay that does not keep frames until acked cannot resend them, so an overflow there is an error', async () => {
  rig.reset();
  S.hello = { ...S.hello, acks: false };
  const runtime = await rig.online();
  rig.session('p_first').receive = () => new Promise(() => {});
  burst(1, 5250);
  assert.equal(runtime.snapshot().phase, 'error');
  assert.match(runtime.snapshot().error ?? '', /overflow/);
  runtime.disconnect();
});

test('large frames hit the byte cap long before the count cap and are left to the relay, which sends them on a fresh socket', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const before = S.sockets;
  const handled: number[] = [];
  const door = gate();
  rig.session('p_first').receive = async (frame: any) => {
    await door.open;
    handled.push(frame.ctr);
  };
  // 40 MB of frames queued while the first is being handled: past 32 MB the rest waits at the relay
  burst(1, 40, { box: 'x'.repeat(1024 * 1024) });
  door.release();
  await time.advance(2500);
  assert.ok(handled.length >= 32 && handled.length <= 34, `handled ${handled.length}`);
  assert.deepEqual(
    handled,
    Array.from({ length: handled.length }, (_, i) => i + 1),
  );
  assert.equal(S.sockets - before, 1, 'the rest is asked for on a fresh socket');
  runtime.disconnect();
});
