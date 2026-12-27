// The phone link reducer on a fake clock, part three: what must not be mistaken for a dead link (a long upload, frames that came in while away), work in the background, and timers it does not set.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HELLO, sim } from './support/linkRig.ts';
import {
  drainMs,
  GOODPUT_UNKNOWN,
  INCOMING_MAX_MS,
  HOLD_MS,
  PARK_MS,
  RENEW_GAP_MS,
  REST_MS,
  type LinkEffect,
} from '../mobile/src/linkReducer.ts';

const has = (fx: LinkEffect[], type: LinkEffect['type']) => fx.some((f) => f.type === type);
const closeOf = (fx: LinkEffect[]) => fx.find((f) => f.type === 'close') as Extract<LinkEffect, { type: 'close' }>;
const stable = () => {
  const s = sim();
  s.bringUp();
  s.settle(20_000);
  return s;
};

test('a photo on a slow uplink is not a dead link: the silence and the answer wait for the bytes ahead of them', () => {
  const s = stable();
  const bytes = 256_000;
  const need = drainMs(bytes, null);
  assert.equal(need, 8000);
  s.send({ type: 'waiting', on: true, queuedBytes: bytes });
  assert.equal(has(s.tick(need + 1400), 'ping'), false, 'nothing is asked while the bytes still leave');
  const ping = s.tick(200).find((f) => f.type === 'ping') as Extract<LinkEffect, { type: 'ping' }>;
  assert.ok(ping.answerMs >= need + 1000, 'and the answer comes after them too');
  // the relay acknowledges the frame just before the answer is due: the socket stays
  s.tick(ping.answerMs - 200);
  s.send({ type: 'progress' });
  s.send({ type: 'acked', bytes, ms: 17_000 });
  s.send({ type: 'waiting', on: false, queuedBytes: 0 });
  assert.equal(s.of('close').length, 0);
  assert.equal(s.snap.state, 'up');
});

test('a link that is really dead during an upload is still found, sooner once its speed is known', () => {
  const found = (teach: boolean) => {
    const s = stable();
    if (teach) for (let i = 0; i < 12; i++) s.send({ type: 'acked', bytes: 256_000, ms: 500 });
    s.send({ type: 'waiting', on: true, queuedBytes: 256_000 });
    const at = s.now;
    while (s.snap.state === 'up') s.tick(100);
    return s.now - at;
  };
  assert.ok(found(false) <= 21_000);
  // however fast it was, 64 kB/s is the most that is counted on
  assert.ok(found(true) <= 10_600);
});

test('only a large frame teaches the speed, and an answer that waited behind an upload does not teach the round trip', () => {
  const small = stable();
  for (let i = 0; i < 20; i++) small.send({ type: 'acked', bytes: 500, ms: 900 });
  small.send({ type: 'acked', bytes: 90_000, ms: 0 });
  small.send({ type: 'waiting', on: true, queuedBytes: 32_000 });
  assert.equal(has(small.tick(1000 + 1000 * (32_000 / GOODPUT_UNKNOWN)), 'ping'), false, 'still the assumed speed');

  const s = stable();
  s.send({ type: 'waiting', on: true, queuedBytes: 64_000 });
  const ping = s.tick(5000).find((f) => f.type === 'ping') as Extract<LinkEffect, { type: 'ping' }>;
  s.tick(1000);
  s.send({ type: 'pong', epoch: ping.epoch });
  s.send({ type: 'waiting', on: false, queuedBytes: 0 });
  const next = s.send({ type: 'foreground', awayMs: 500 }).find((f) => f.type === 'ping') as Extract<LinkEffect, { type: 'ping' }>;
  assert.equal(next.answerMs, 1000, 'the next question expects the round trip measured before');
});

test('a socket that delivered frames while the app was away is asked, not replaced; a silent one is replaced', () => {
  const s = stable();
  s.send({ type: 'waiting', on: true, queuedBytes: 100 });
  s.send({ type: 'background' });
  for (let i = 0; i < 12; i++) {
    s.tick(1000);
    s.send({ type: 'progress' });
  }
  const back = s.send({ type: 'foreground', awayMs: 12_000 });
  assert.ok(has(back, 'ping') && !has(back, 'close'));

  const quiet = stable();
  quiet.send({ type: 'waiting', on: true, queuedBytes: 100 });
  quiet.send({ type: 'background' });
  quiet.jump(12_000);
  const cut = quiet.send({ type: 'foreground', awayMs: 12_000 });
  assert.equal(closeOf(cut).reason, 'away');
  assert.ok(has(cut, 'dial'));
});

test('a page that was busy for seconds does not cost the socket when frames came in just before', () => {
  const s = stable();
  s.send({ type: 'waiting', on: true, queuedBytes: 100 });
  s.jump(7000);
  const late = s.fire();
  assert.equal(has(late, 'close'), false);
  assert.equal(s.snap.state, 'up');
});

test('a dial that slept past its deadline is replaced when the app comes back; a fresh one goes on', () => {
  const s = sim();
  s.send({ type: 'want', reason: 'selected', on: true });
  s.jump(30_000);
  const back = s.send({ type: 'foreground', awayMs: 30_000 });
  assert.ok(has(back, 'cancelDial') && has(back, 'dial'));
  const fresh = sim();
  fresh.send({ type: 'want', reason: 'selected', on: true });
  fresh.tick(500);
  assert.equal(has(fresh.send({ type: 'foreground', awayMs: 30_000 }), 'cancelDial'), false);
});

test('in the background only an urgent want dials: an approval from a notification goes out and the link stops soon after', () => {
  const s = sim();
  s.send({ type: 'background' });
  s.send({ type: 'want', reason: 'home', on: true });
  s.tick(60_000);
  assert.equal(s.of('dial').length, 0, 'a screen that mounts in the background waits for the app');
  assert.ok(has(s.send({ type: 'want', reason: 'approve', on: true, urgent: true }), 'dial'));
  s.tick(600);
  s.send({ type: 'opened', epoch: s.lastDial(), hello: HELLO });
  s.tick(300);
  s.send({ type: 'want', reason: 'approve', on: false });
  assert.equal(s.snap.state, 'up', 'the approval was answered; the socket rests one second more');
  assert.equal(has(s.tick(REST_MS - 1), 'close'), false);
  assert.equal(closeOf(s.tick(1)).reason, 'background');
  assert.equal(s.snap.state, 'idle');
  s.send({ type: 'foreground', awayMs: 61_000 });
  s.tick(1000);
  assert.equal(s.of('dial').length, 2, 'the screen gets its link when the app is back');
});

test('an urgent want holds the link 25 s at most, and a send that ends does not cut it short', () => {
  const s = stable();
  s.autoPong = true;
  s.send({ type: 'waiting', on: true, queuedBytes: 50 });
  s.send({ type: 'background' });
  s.tick(2000);
  s.send({ type: 'want', reason: 'approve', on: true, urgent: true });
  const from = s.now;
  s.tick(PARK_MS);
  s.send({ type: 'waiting', on: false, queuedBytes: 0 });
  assert.equal(s.snap.state, 'up');
  assert.equal(has(s.tick(from + HOLD_MS - s.now - 1), 'close'), false);
  assert.equal(closeOf(s.tick(1)).reason, 'background');
  // in front an urgent want is a want like any other
  const front = stable();
  front.send({ type: 'want', reason: 'approve', on: true, urgent: true });
  front.send({ type: 'want', reason: 'selected', on: false });
  front.settle(60_000);
  assert.equal(front.snap.state, 'up');
});

test('a reply that streams sets no timer per frame, and the idle question still comes', () => {
  const s = stable();
  s.send({ type: 'progress' });
  const wakes = s.of('wake').length;
  for (let i = 0; i < 300; i++) {
    s.tick(16);
    s.send({ type: 'progress' });
  }
  assert.ok(s.of('wake').length - wakes <= 2, `${s.of('wake').length - wakes} timers for 300 frames`);
  const at = s.now;
  while (s.of('ping').at(-1)!.at < at) s.tick(100);
  assert.equal(s.of('ping').at(-1)!.at - at, 10_000);
});

test('a renewed token that looks expired already is not renewed every second', () => {
  const s = sim();
  s.bringUp(600, { ...HELLO, tokenExpiresAt: 0 });
  s.autoPong = true;
  let renewals = 0;
  for (let i = 0; i < 120; i++) {
    if (has(s.tick(1000), 'renewToken')) {
      renewals++;
      s.send({ type: 'tokenRenewed', expiresAt: 0 });
    }
  }
  assert.ok(renewals >= 2 && renewals <= 1 + Math.ceil(120_000 / RENEW_GAP_MS), `${renewals} renewals in two minutes`);
  assert.equal(s.snap.state, 'up');
});

test('the network named for the first time after a start is no change: the dial and the socket go on', () => {
  const s = sim('unknown');
  s.send({ type: 'want', reason: 'selected', on: true });
  assert.equal(s.snap.cause, null, 'not known is not offline');
  assert.equal(has(s.send({ type: 'network', net: 'wifi' }), 'cancelDial'), false);
  s.tick(400);
  s.send({ type: 'opened', epoch: 1, hello: HELLO });
  s.autoPong = true;
  s.settle(3000);
  s.autoPong = true;
  s.send({ type: 'network', net: 'unknown' });
  s.send({ type: 'network', net: 'wifi' });
  assert.equal(s.of('close').length, 0);
  assert.equal(closeOf(s.send({ type: 'network', net: 'cellular' })).reason, 'network changed');
});

test('a busy computer is waited for quietly: the questions to the link come further and further apart', () => {
  const s = stable();
  s.autoPong = true;
  s.send({ type: 'waiting', on: true, queuedBytes: 0 });
  const from = s.now;
  s.tick(30_000);
  const at = s
    .of('ping')
    .map((p) => p.at - from)
    .filter((t) => t > 0);
  assert.deepEqual(at, [1500, 4500, 10_500, 20_500]);
  // a frame from the computer starts the count again
  s.send({ type: 'progress' });
  const again = s.now;
  s.tick(1500);
  assert.equal(s.of('ping').at(-1)!.at - again, 1500);
});

test('before any round trip is known a question waits 1.5 s for its answer', () => {
  const s = sim();
  s.bringUp(0);
  const ping = s.send({ type: 'foreground', awayMs: 100 }).find((f) => f.type === 'ping') as Extract<LinkEffect, { type: 'ping' }>;
  assert.equal(ping.answerMs, 1500);
});

test("a page that wakes late in the middle of the relay's refusal wait does not end the wait", () => {
  let waiting = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const refused = () => {
      const s = sim('wifi', seed);
      s.send({ type: 'want', reason: 'selected', on: true });
      s.send({ type: 'dialFailed', epoch: 1, refusalCode: 4503 });
      return s;
    };
    const punctual = refused();
    while (punctual.of('dial').length === 1) punctual.tick(1);
    const over = punctual.of('dial')[1].at;
    const late = refused();
    late.jump(11_100);
    late.fire();
    assert.equal(late.of('dial').length, over <= 11_100 ? 2 : 1, `seed ${seed}: the wait ends at ${over}`);
    if (over > 11_100) waiting++;
  }
  assert.ok(waiting > 3);
});

const pingOf = (fx: LinkEffect[]) => fx.find((f) => f.type === 'ping') as Extract<LinkEffect, { type: 'ping' }>;

test('a large message the relay announces gives a question outstanding the time the bytes need at 32 kB/s, until the speed is measured', () => {
  const s = stable();
  const ping = pingOf(s.send({ type: 'foreground', awayMs: 100 }));
  assert.equal(ping.answerMs, 1000);
  s.send({ type: 'incoming', bytes: 32_000 });
  assert.equal(has(s.tick(2999), 'close'), false, '1 s of patience and 2 s for twice the time 32 kB needs');
  assert.equal(closeOf(s.tick(1)).reason, 'ping unanswered');
});

test('the silence of a waiting request moves back by the time the announced bytes need', () => {
  const quiet = stable();
  quiet.send({ type: 'waiting', on: true, queuedBytes: 0 });
  const plain = quiet.tick(5000).find((f) => f.type === 'ping');
  assert.ok(plain);
  const s = stable();
  s.send({ type: 'waiting', on: true, queuedBytes: 0 });
  s.send({ type: 'incoming', bytes: 32_000 });
  const at = s.of('ping').length;
  s.tick(5000);
  assert.equal(s.of('ping').length, at + 1);
  assert.equal(s.of('ping').at(-1)!.at - quiet.of('ping').at(-1)!.at, 2000);
});

test('a question asked while a large message is on its way waits for it too, to the longest wait of a minute', () => {
  const s = stable();
  s.send({ type: 'incoming', bytes: 320_000 });
  assert.equal(pingOf(s.send({ type: 'foreground', awayMs: 100 })).answerMs, 1000 + 20_000);
  const big = stable();
  big.send({ type: 'incoming', bytes: 100_000_000 });
  assert.equal(pingOf(big.send({ type: 'foreground', awayMs: 100 })).answerMs, 1000 + INCOMING_MAX_MS);
});

test('the speed of a message that arrived is measured and sizes the wait for the next one', () => {
  const s = stable();
  s.send({ type: 'incoming', bytes: 64_000 });
  s.tick(1000);
  s.send({ type: 'progress' });
  assert.equal(pingOf(s.send({ type: 'foreground', awayMs: 100 })).answerMs, 1000, 'what arrived is no longer awaited');
  s.send({ type: 'incoming', bytes: 64_000 });
  assert.equal(has(s.tick(2999), 'close'), false, '64 kB/s measured: 2 s, not the 4 s of the unknown speed');
  assert.equal(closeOf(s.tick(1)).reason, 'ping unanswered');
});

/** A page of a long chat (160 KB) arrives in `ms`, while its request waits. */
const page = (s: ReturnType<typeof sim>, ms: number) => {
  s.send({ type: 'waiting', on: true, queuedBytes: 0 });
  s.send({ type: 'incoming', bytes: 160_000 });
  s.autoPong = false;
  s.tick(ms);
  if (s.snap.state === 'up') s.send({ type: 'progress' });
  s.send({ type: 'waiting', on: false, queuedBytes: 0 });
  return s.of('close').length;
};

test('a network that was fast and turned slow is not a dead one: a page that takes seconds after one that took an instant arrives on the same socket', () => {
  const s = stable();
  assert.equal(page(s, 1), 0, '160 MB/s measured');
  assert.equal(page(s, 5300), 0, 'the same Wi-Fi at 30 kB/s');
  assert.equal(page(s, 5300), 0);
  assert.equal(s.snap.state, 'up');
});

test('a slower moment sizes the next wait at once, a faster one little by little', () => {
  const s = stable();
  page(s, 1);
  page(s, 6400); // 25 kB/s
  s.send({ type: 'incoming', bytes: 50_000 });
  assert.equal(pingOf(s.send({ type: 'foreground', awayMs: 100 })).answerMs, 1000 + 4000, 'twice the time at 25 kB/s');
  s.tick(1);
  s.send({ type: 'progress' });
  s.send({ type: 'incoming', bytes: 50_000 });
  const next = pingOf(s.send({ type: 'foreground', awayMs: 100 })).answerMs;
  assert.ok(next < 5000 && next > 3500, `a quarter of the way to the most that is believed: ${next}`);
});

test('a question that got no answer while bytes were on their way gives those of the next one twice the time too', () => {
  const s = stable();
  s.send({ type: 'incoming', bytes: 64_000 });
  assert.equal(pingOf(s.send({ type: 'foreground', awayMs: 100 })).answerMs, 1000 + 4000);
  assert.equal(closeOf(s.tick(5000)).reason, 'ping unanswered');
  s.tick(600);
  s.send({ type: 'opened', epoch: s.lastDial(), hello: HELLO });
  s.send({ type: 'incoming', bytes: 64_000 });
  assert.equal(pingOf(s.send({ type: 'foreground', awayMs: 100 })).answerMs, 2000 + 8000, 'down');
  const up = stable();
  up.send({ type: 'waiting', on: true, queuedBytes: 64_000 });
  assert.equal(pingOf(up.send({ type: 'foreground', awayMs: 100 })).answerMs, 1000 + 2000);
  up.tick(3000);
  up.tick(600);
  up.send({ type: 'opened', epoch: up.lastDial(), hello: HELLO });
  assert.equal(pingOf(up.send({ type: 'foreground', awayMs: 100 })).answerMs, 2000 + 4000, 'and up');
});

test('what was measured on one network says nothing of another one', () => {
  const s = stable();
  assert.equal(page(s, 12_000), 0, '13 kB/s');
  s.send({ type: 'acked', bytes: 20_000, ms: 10_000 });
  s.send({ type: 'network', net: 'cellular' });
  s.tick(600);
  s.send({ type: 'opened', epoch: s.lastDial(), hello: HELLO });
  s.send({ type: 'waiting', on: true, queuedBytes: 32_000 });
  s.send({ type: 'incoming', bytes: 32_000 });
  assert.equal(pingOf(s.send({ type: 'foreground', awayMs: 100 })).answerMs, 1000 + 1000 + 2000, 'the unknown 32 kB/s both ways');
  // a drop and a dial on the same network keep what was measured there
  const same = stable();
  page(same, 12_000);
  same.send({ type: 'closed', epoch: same.lastDial(), code: 1006 });
  same.tick(1200);
  same.send({ type: 'opened', epoch: same.lastDial(), hello: HELLO });
  same.send({ type: 'incoming', bytes: 32_000 });
  assert.equal(pingOf(same.send({ type: 'foreground', awayMs: 100 })).answerMs, 1000 + 4800);
});

test('a message announced and answered in the same instant says nothing of the speed; a link that is not up ignores the announcement', () => {
  const s = stable();
  s.send({ type: 'incoming', bytes: 64_000 });
  s.send({ type: 'progress' });
  assert.equal(pingOf(s.send({ type: 'foreground', awayMs: 100 })).answerMs, 1000);
  s.send({ type: 'incoming', bytes: 64_000 });
  assert.equal(has(s.tick(4999), 'close'), false, 'still the unknown 32 kB/s: 4 s on top of 1 s');
  assert.equal(closeOf(s.tick(1)).reason, 'ping unanswered');
  const down = sim();
  down.send({ type: 'incoming', bytes: 64_000 });
  down.send({ type: 'progress' });
  assert.equal(down.snap.state, 'idle');
  down.bringUp();
  assert.equal(pingOf(down.send({ type: 'foreground', awayMs: 100 })).answerMs, 1000);
});

/** Lets the dial in flight run out of its time and returns the time the next dial is given. */
function nextDialMs(s: ReturnType<typeof sim>, act: () => void = () => undefined) {
  const dials = s.of('dial').length;
  act();
  while (s.of('dial').length === dials) s.tick(100);
  return s.of('dial').at(-1)!.effect.deadlineMs;
}

test('a dial that ran out of time gives the next one twice as long: 6, 12, then 20 s at most', () => {
  const s = sim();
  s.send({ type: 'want', reason: 'selected', on: true });
  const given = [s.of('dial')[0].effect.deadlineMs];
  for (let i = 0; i < 4; i++) given.push(nextDialMs(s));
  assert.deepEqual(given, [6000, 12_000, 20_000, 20_000, 20_000]);
  assert.equal(s.of('cancelDial').length, 4, 'each dial that ran out of time was let go');
});

test('a dial that failed at once does not lengthen the next one', () => {
  const s = sim();
  s.send({ type: 'want', reason: 'selected', on: true });
  for (let i = 0; i < 3; i++) {
    s.send({ type: 'dialFailed', epoch: s.lastDial() });
    assert.equal(nextDialMs(s), 6000);
  }
});

test('the longer dial time is forgotten when the person comes back, when the network changes and when a dial opens', () => {
  /** The first dial ran out of its time and the next one has not started. */
  const between = () => {
    const s = sim();
    s.send({ type: 'want', reason: 'selected', on: true });
    while (s.of('cancelDial').length === 0) s.tick(100);
    assert.equal(s.of('dial').length, 1);
    return s;
  };
  const kept = between();
  assert.equal(nextDialMs(kept), 12_000, 'left alone it is twice as long');
  const back = between();
  assert.equal(
    nextDialMs(back, () => back.send({ type: 'foreground', awayMs: 100 })),
    6000,
    'a return',
  );
  const moved = between();
  assert.equal(
    nextDialMs(moved, () => moved.send({ type: 'network', net: 'cellular' })),
    6000,
    'a network change',
  );
  const opened = sim();
  opened.send({ type: 'want', reason: 'selected', on: true });
  nextDialMs(opened);
  opened.send({ type: 'opened', epoch: opened.lastDial(), hello: HELLO });
  assert.equal(
    nextDialMs(opened, () => opened.send({ type: 'closed', epoch: opened.lastDial(), code: 1006 })),
    6000,
    'a dial that opened',
  );
});

test('a send that starts after the app went to the background moves the stop out to the 25 s hold; with none the link stops at 5 s', () => {
  const idle = stable();
  idle.autoPong = true;
  idle.send({ type: 'background' });
  assert.ok(has(idle.tick(PARK_MS), 'close'));
  const s = stable();
  s.autoPong = true;
  s.send({ type: 'background' });
  s.tick(1000);
  s.send({ type: 'waiting', on: true, queuedBytes: 100 });
  assert.equal(has(s.tick(HOLD_MS - 1000 - 1), 'close'), false);
  assert.equal(closeOf(s.tick(1)).reason, 'background');
  assert.equal(s.snap.state, 'idle');
});

test("the relay's word about a computer is not activity: a chat that only hears it falls back to the slow idle question", () => {
  const idleAfterLastWord = (event: boolean) => {
    const s = sim();
    s.bringUp();
    s.autoPong = true;
    for (let i = 0; i < 14; i++) {
      s.tick(5000);
      s.send({ type: 'progress', event });
    }
    const last = s.now;
    const pings = s.of('ping').length;
    s.tick(60_000);
    return s.of('ping')[pings].at - last;
  };
  assert.equal(idleAfterLastWord(false), 10_000);
  assert.equal(idleAfterLastWord(true), 30_000);
});
