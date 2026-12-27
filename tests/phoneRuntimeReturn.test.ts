// The app returning after an absence and a socket that goes quiet: a socket that heard nothing is replaced by a fresh one, the relay's unacknowledged frames come on it once and in order, and the phone stays online with only the screens reading again.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig } from './support/phone/runtime-rig.ts';

const holdPath = '../mobile/src/backgroundHold.ts';
const { backgroundHold } = await import(holdPath);

const S = rig.state;
const AWAY = 120_000;
const outcome = (promise: Promise<unknown>) =>
  promise.then(
    (value) => ({ value }),
    (error: Error) => ({ error: error.message }),
  );

/** What the person is shown, in every change from now on. */
const watch = (runtime: any) => {
  const seen: Array<[string, string | null, string | null]> = [];
  runtime.subscribe(() => {
    const s = runtime.snapshot();
    seen.push([s.phase, s.error ?? null, s.calm?.line?.kind ?? null]);
  });
  return seen;
};
/** The phone is suspended: no timer runs and the clock goes on. */
const sleep = (t: any, ms: number) => t.mock.timers.setTime(Date.now() + ms);
const nothingShown = (seen: Array<[string, string | null, string | null]>) =>
  seen.every(([phase, error, line]) => phase === 'online' && error === null && line === null);

test('a return after a real absence fetches what the relay holds on a fresh socket, in order, without leaving online', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const shown = runtime.snapshot();
  for (let ctr = 1; ctr <= 3; ctr++) rig.frame({ pair: 'p_first', ctr });
  await rig.settle();
  sleep(t, AWAY);
  const seen = watch(runtime);
  rig.foreground(AWAY);
  await time.advance(2000);
  assert.equal(S.sockets, 2, 'one fresh socket');
  assert.deepEqual(S.drops, [{ code: 4002, reason: 'away' }]);
  // frames 4-9 sat unacknowledged at the relay while the old socket delivered nothing: it sends them again, in order, on the new one
  for (let ctr = 4; ctr <= 9; ctr++) rig.frame({ pair: 'p_first', ctr });
  await rig.settle();
  assert.deepEqual(
    rig.session('p_first').received.map((frame: any) => frame.ctr),
    [1, 2, 3, 4, 5, 6, 7, 8, 9],
    'every frame once and in order',
  );
  assert.equal(nothingShown(seen), true, 'nothing visible changed');
  const now = runtime.snapshot();
  assert.deepEqual([now.phase, now.generation, now.selectedPair], ['online', shown.generation, 'p_first']);
  assert.equal(now.relinks, (shown.relinks ?? 0) + 1, 'the screens read again in place');
  runtime.disconnect();
});

test('Reconnect brings a fresh socket to a computer that reads as connected, Connect keeps the one there is; a computer that is away is asked for as ever', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  await runtime.connect('p_first');
  assert.equal(S.sockets, 1, 'it is there: nothing to do');
  const asked = outcome(runtime.reconnect('p_first'));
  await time.advance(2000);
  assert.deepEqual(await asked, { value: undefined });
  assert.equal(S.sockets, 2, 'a person who doubts the connection does not get the old one’s word for it');
  assert.deepEqual(S.drops, [{ code: 1000, reason: 'asked by hand' }]);
  assert.equal(runtime.snapshot().phase, 'online');
  runtime.disconnect();

  rig.reset();
  const other = await rig.ready();
  rig.listing({ p_first: 'gone' });
  const away = outcome(other.reconnect('p_first'));
  await time.advance(2000);
  assert.deepEqual(await away, { error: 'Computer is offline' });
  assert.deepEqual([S.sockets, S.drops.length], [1, 0], 'the first socket says so, and it is kept');
  other.disconnect();
});

test('a short absence keeps the socket it has', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  rig.background();
  await time.advance(2000);
  rig.foreground(2000);
  rig.foreground(0);
  await time.advance(2000);
  assert.equal(S.sockets, 1);
  assert.equal(runtime.snapshot().relinks ?? 0, 0);
  runtime.disconnect();
});

test('a healthy relay after a long absence is asked once and kept', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const generation = runtime.snapshot().generation;
  // the app stayed in front, so the relay was heard from a moment ago: the return only asks
  await time.advance(1000);
  rig.foreground(AWAY);
  rig.foreground(AWAY);
  await time.advance(1000);
  assert.equal(S.pings, 1);
  assert.equal(S.sockets, 1, 'returning to a healthy app never cycles the socket');
  assert.equal(runtime.snapshot().generation, generation);
  assert.equal(runtime.snapshot().phase, 'online');
  runtime.disconnect();
});

test('a return while frames are still being applied keeps them and replaces the socket once', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const handled: number[] = [];
  rig.session('p_first').receive = async (frame: any) => {
    await gate;
    handled.push(frame.ctr);
  };
  for (let ctr = 1; ctr <= 5; ctr++) rig.frame({ pair: 'p_first', ctr });
  await rig.settle();
  rig.background();
  await time.advance(AWAY, 1000);
  rig.foreground(AWAY);
  rig.foreground(AWAY);
  await time.advance(2000);
  assert.equal(S.sockets, 2, 'once');
  assert.deepEqual(handled, [], 'the frames waiting in the inbox are still waiting');
  release();
  await time.advance(500);
  assert.deepEqual(handled, [1, 2, 3, 4, 5], 'and none of them was thrown away');
  assert.equal(runtime.snapshot().phase, 'online');
  runtime.disconnect();
});

test('a connection that ended before the return is not opened again by it', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  rig.background();
  runtime.disconnect();
  await time.advance(AWAY, 1000);
  rig.foreground(AWAY);
  await time.advance(5000);
  assert.equal(S.sockets, 1);
  assert.equal(runtime.snapshot().selectedPair, null);
});

test('a computer being waited for is looked for again on a fresh socket at the return', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const shown = runtime.snapshot();
  rig.presence('p_first', 'gone');
  await time.advance(3500);
  assert.equal(runtime.snapshot().phase, 'offline');
  rig.background();
  await time.advance(60_000, 1000);
  assert.equal(S.sockets, 1);
  // the relay's word on the new socket says the computer came back meanwhile
  rig.listing({ p_first: 'online' });
  rig.foreground(60_000);
  await time.advance(2000);
  assert.equal(S.sockets, 2);
  const now = runtime.snapshot();
  assert.deepEqual([now.phase, now.generation, now.selectedPair], ['online', shown.generation, 'p_first']);
  assert.equal(now.relinks, (shown.relinks ?? 0) + 1);
  runtime.disconnect();
});

test('a reopen that fails is shown after 3 s, as any lost connection is, and the phone comes back by itself', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const shown = runtime.snapshot();
  rig.background();
  await time.advance(AWAY, 1000);
  S.dial = 'fail';
  rig.foreground(AWAY);
  await time.advance(2500);
  assert.equal(runtime.snapshot().phase, 'online', 'inside 3 s nothing is said');
  await time.advance(1000);
  assert.equal(runtime.snapshot().phase, 'offline');
  assert.equal(runtime.snapshot().calm?.line?.kind, 'reconnecting');
  S.dial = 'open';
  await time.advance(8000);
  const now = runtime.snapshot();
  assert.deepEqual([now.phase, now.generation, now.calm?.line ?? null], ['online', shown.generation, null]);
  runtime.disconnect();
});

test('an online socket that went quiet and does not answer is replaced, with the phone staying online', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const shown = runtime.snapshot();
  const seen = watch(runtime);
  await time.advance(9000, 1000);
  assert.equal(S.pings, 0, 'not asked before it has been quiet');
  S.ping = 'lose';
  await time.advance(2000, 500);
  assert.equal(S.pings, 1);
  await time.advance(2500, 500);
  S.ping = 'answer';
  await time.advance(1000, 500);
  assert.equal(S.sockets, 2, 'one fresh socket');
  assert.equal(S.drops.at(-1)?.code, 4000);
  assert.equal(runtime.snapshot().phase, 'online');
  assert.equal(nothingShown(seen), true);
  assert.equal(runtime.snapshot().relinks, (shown.relinks ?? 0) + 1);
  runtime.disconnect();
});

test('a quiet socket that answers is kept, and a socket that keeps receiving is never asked', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  await time.advance(11_000, 500);
  assert.equal(S.pings, 1);
  assert.equal(S.sockets, 1, 'it answered: nothing is replaced');
  for (let i = 0; i < 8; i++) {
    await time.advance(5000, 500);
    rig.heard();
  }
  assert.equal(S.pings, 1, 'something heard every 5 s keeps the next question away');
  assert.equal(S.sockets, 1);
  runtime.disconnect();
});

test('a socket whose question cannot even be sent is replaced at once and the phone stays online', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  S.ping = 'fail';
  await time.advance(11_000, 500);
  S.ping = 'answer';
  await time.advance(2000, 500);
  assert.equal(S.sockets, 2);
  assert.equal(runtime.snapshot().phase, 'online');
  runtime.disconnect();
});

test('a disconnected runtime asks nothing', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  runtime.disconnect();
  await time.advance(60_000, 1000);
  assert.equal(S.pings, 0);
  assert.equal(S.sockets, 1);
});

test('work asked for while the app is behind waits for it, is made when the app returns, and a disconnect cancels what still waits', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.ready();
  rig.background();
  const registered = outcome(runtime.pushRegister('apns', 'tok'));
  const second = outcome(runtime.pushRegister('apns', 'other'));
  await time.advance(10_000, 1000);
  assert.equal(S.sockets, 0, 'nothing is opened for it behind the lock screen');
  rig.foreground(10_000);
  await time.advance(2000);
  assert.deepEqual(await Promise.all([registered, second]), [{ value: undefined }, { value: undefined }]);
  assert.equal(S.sockets, 1);
  rig.background();
  await time.advance(10_000, 1000);
  const waiting = outcome(runtime.pushRegister('apns', 'late'));
  await time.advance(1000);
  runtime.disconnect();
  assert.deepEqual(await waiting, { error: 'Connection cancelled' });
});

test('a computer asked for behind the lock screen is connected at once, and the link parks after the 25 s it was given', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.ready();
  rig.background();
  await runtime.connect('p_first');
  assert.equal(runtime.snapshot().phase, 'online');
  await time.advance(20_000, 1000);
  assert.deepEqual(S.drops, [], 'still connected inside the hold');
  await time.advance(7000, 1000);
  assert.deepEqual(S.drops, [{ code: 1000, reason: 'background' }]);
  runtime.disconnect();
});

test('a computer’s name is in the line that says it is offline', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  S.pairs[0] = { ...S.pairs[0], name: 'Studio Mac' };
  const runtime = await rig.online();
  rig.presence('p_first', 'gone');
  await time.advance(3500);
  assert.equal(runtime.snapshot().calm?.chip?.text, 'Studio Mac · Offline');
  runtime.disconnect();
});

test('the computer saying it skipped events has the screens read again, unless a reading began on this socket a moment ago', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  rig.push({ kind: 'event', ev: 'live.missed' });
  assert.equal(runtime.snapshot().relinks ?? 0, 0, 'the first reading is only just over');
  await time.advance(3500);
  rig.push({ kind: 'event', ev: 'live.missed' });
  assert.equal(runtime.snapshot().relinks, 1);
  rig.push({ kind: 'event', ev: 'live.missed' });
  assert.equal(runtime.snapshot().relinks, 1, 'and the reading just begun covers a second word');
  runtime.disconnect();
});

test('what is on its way as the person leaves keeps the phone awake until it is answered, and one second more', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const calls: string[] = [];
  const listeners = new Set<(e: { why: string; token: number }) => void>();
  const original = backgroundHold.load;
  backgroundHold.load = () => ({
    begin: (reason: string) => (calls.push(`begin:${reason}`), 7),
    end: (token: number) => void calls.push(`end:${token}`),
    addListener: (_event: string, listener: (e: { why: string; token: number }) => void) => (
      listeners.add(listener), { remove: () => void listeners.delete(listener) }
    ),
  });
  try {
    const runtime = await rig.online();
    const sent = runtime.request('chat.send', {});
    await rig.settle();
    rig.background();
    assert.deepEqual(calls, ['begin:send']);
    await time.advance(5000, 1000);
    rig.answer({ sent: true });
    assert.deepEqual(await sent, { sent: true });
    await time.advance(500);
    assert.deepEqual(calls, ['begin:send'], 'held a moment longer for what may follow the answer');
    await time.advance(1000);
    assert.deepEqual(calls, ['begin:send', 'end:7']);
    // the system takes the time back while a second send is on its way: nothing is ended twice and nothing fails
    rig.foreground(0);
    const again = runtime.request('chat.send', {});
    await rig.settle();
    rig.background();
    assert.deepEqual(calls.slice(2), ['begin:send']);
    for (const listener of listeners) listener({ why: 'system', token: 7 });
    assert.equal(runtime.snapshot().phase, 'online');
    rig.answer({ sent: true });
    assert.deepEqual(await again, { sent: true });
    assert.deepEqual(calls.slice(2), ['begin:send']);
    runtime.disconnect();
  } finally {
    backgroundHold.load = original;
  }
});

test('a large message waiting for its answer is waited for as long as its bytes need to leave, and less once a fast upload was acknowledged', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const slow = await rig.online();
  S.relayOptions.onHeld(320_000);
  await time.advance(7000, 500);
  assert.equal(S.pings, 0, 'at the speed assumed for a poor link the bytes need 10 s to leave');
  slow.disconnect();
  rig.reset();
  const fast = await rig.online();
  S.relayOptions.onAcked(1_000_000, 1000);
  S.relayOptions.onHeld(320_000);
  await time.advance(7000, 500);
  assert.equal(S.pings, 1, 'at the most a measured speed is trusted for they need 5 s, so the relay is asked');
  assert.equal(S.sockets, 1);
  fast.disconnect();
});
