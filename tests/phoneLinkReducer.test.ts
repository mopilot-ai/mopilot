// The phone link reducer on a fake clock, part one: the three rules, the timers of section 1.4, backoff and the flap guard (rows 2-13, 31).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HELLO, sim } from './support/linkRig.ts';
import { type LinkEffect } from '../mobile/src/linkReducer.ts';

const kinds = (fx: LinkEffect[]) => fx.map((f) => f.type);
const has = (fx: LinkEffect[], type: LinkEffect['type']) => fx.some((f) => f.type === type);
const closeOf = (fx: LinkEffect[]) => fx.find((f) => f.type === 'close') as Extract<LinkEffect, { type: 'close' }>;
const stable = () => {
  const s = sim();
  s.bringUp();
  s.settle(20_000);
  return s;
};

test('row 2 and 3: a short return pings, and a ping nobody answers closes the socket and dials at once', () => {
  for (const away of [1000, 5000]) {
    const s = stable();
    const ping = s.send({ type: 'foreground', awayMs: away }).find((f) => f.type === 'ping') as Extract<LinkEffect, { type: 'ping' }>;
    assert.equal(ping.answerMs, 1000);
    assert.equal(s.snap.checking, true);
    assert.deepEqual(kinds(s.tick(999)), []);
    const fx = s.tick(1);
    assert.equal(closeOf(fx).code, 4000);
    assert.ok(has(fx, 'dial'));
    assert.equal(s.snap.cause, 'checkFailed');
    s.tick(600);
    s.send({ type: 'opened', epoch: s.lastDial(), hello: HELLO });
    assert.equal(s.snap.state, 'up');
    assert.equal(s.snap.cause, null);
  }
});

test('row 3: a long return closes and dials without asking, and a live socket that answers the ping changes nothing', () => {
  for (const away of [30_000, 600_000]) {
    const s = stable();
    s.jump(away);
    const fx = s.send({ type: 'foreground', awayMs: away });
    assert.ok(has(fx, 'close') && has(fx, 'dial') && !has(fx, 'ping'));
  }
  const s = stable();
  const ping = s.send({ type: 'foreground', awayMs: 5000 }).find((f) => f.type === 'ping') as Extract<LinkEffect, { type: 'ping' }>;
  s.tick(300);
  s.send({ type: 'pong', epoch: ping.epoch });
  assert.equal(s.snap.checking, false);
  assert.deepEqual(
    kinds(s.tick(5000)).filter((k) => k === 'close' || k === 'dial'),
    [],
  );
  assert.equal(s.snap.state, 'up');
});

test('row 4: something waits on a silent link: the budget, then a ping, then close and dial', () => {
  const s = stable();
  s.send({ type: 'waiting', on: true, queuedBytes: 0 });
  assert.equal(has(s.tick(1499), 'ping'), false);
  assert.ok(has(s.tick(1), 'ping'));
  const fx = s.tick(1000);
  assert.ok(has(fx, 'close') && has(fx, 'dial'));
  s.send({ type: 'waiting', on: false, queuedBytes: 0 });
});

test('row 4 and 7: an idle half-open link is found by the idle ping, 10 s after the last frame while active', () => {
  const s = sim();
  s.bringUp();
  s.send({ type: 'progress' });
  const fx = s.tick(11_000);
  assert.ok(has(fx, 'ping'));
  assert.equal(s.of('ping')[0].at, 10_600);
  assert.ok(has(fx, 'close'));
  assert.ok(s.log.at(-1)!.at <= 11_700);
});

test('the idle ping slows to every 30 s after a minute without activity, and never runs in the background', () => {
  const s = sim();
  s.bringUp();
  s.settle(120_000);
  const times = s.of('ping').map((p) => p.at);
  assert.equal(times[0] - 600, 10_000);
  assert.ok(times.some((t, i) => i > 0 && t - times[i - 1] === 30_000));
  s.send({ type: 'background' });
  assert.equal(kinds(s.tick(3000)).includes('ping'), false);
});

test('row 5 and 11: a changed network type closes and dials at once, cancelling a dial that is in flight', () => {
  const s = stable();
  const fx = s.send({ type: 'network', net: 'cellular' });
  assert.equal(closeOf(fx).code, 4001);
  assert.ok(has(fx, 'dial'));
  const first = s.lastDial();
  s.tick(3000);
  assert.equal(s.snap.state, 'down');
  const again = s.send({ type: 'network', net: 'wifi' });
  assert.deepEqual(
    again.filter((f) => f.type === 'cancelDial').map((f) => (f as { epoch: number }).epoch),
    [first],
  );
  assert.ok(has(again, 'dial') && s.lastDial() > first);
});

test('a network report of the same type pings an up link and does nothing to a dial in flight', () => {
  const s = stable();
  assert.ok(has(s.send({ type: 'network', net: 'wifi' }), 'ping'));
  s.send({ type: 'pong', epoch: s.lastDial() });
  const t = sim();
  t.send({ type: 'want', reason: 'selected', on: true });
  assert.deepEqual(
    kinds(t.send({ type: 'network', net: 'wifi' })).filter((k) => k !== 'wake'),
    [],
  );
});

test('row 6: a "no network" report asks a live socket first; one that does not answer is down as offline and is tried every 5 s', () => {
  const s = stable();
  const fx = s.send({ type: 'network', net: 'none' });
  assert.ok(has(fx, 'ping') && !has(fx, 'close'));
  assert.equal(s.snap.state, 'up');
  s.tick(1000);
  assert.equal(s.snap.state, 'down');
  assert.equal(s.snap.cause, 'offline');
  assert.deepEqual(kinds(s.send({ type: 'network', net: 'none' })), []);
  const dials = s.of('dial').length;
  s.tick(4999);
  assert.equal(s.of('dial').length, dials, 'nothing for 5 s');
  s.tick(1);
  assert.equal(s.of('dial').length, dials + 1, 'then a try, in case the report was wrong');
  s.send({ type: 'dialFailed', epoch: s.lastDial() });
  const back = s.send({ type: 'network', net: 'wifi' });
  assert.equal(s.snap.cause, null);
  assert.equal(s.snap.downSince, s.of('close')[0].at);
  assert.ok(has(back, 'dial') || has(s.tick(1000), 'dial'));
});

test('row 6: airplane mode closes the socket itself, which is offline at once', () => {
  const s = stable();
  s.send({ type: 'network', net: 'none' });
  s.send({ type: 'closed', epoch: s.lastDial() });
  assert.equal(s.snap.state, 'down');
  assert.equal(s.snap.cause, 'offline');
  assert.equal(s.snap.downSince, s.now);
});

test('a wrong "no network" costs nothing: the socket that answers stays, and the same network named again keeps it', () => {
  const s = stable();
  const ping = s.send({ type: 'network', net: 'none' }).find((f) => f.type === 'ping') as Extract<LinkEffect, { type: 'ping' }>;
  s.send({ type: 'pong', epoch: ping.epoch });
  s.settle(8000);
  s.autoPong = true;
  s.send({ type: 'network', net: 'wifi' });
  s.settle(8000);
  assert.equal(s.snap.state, 'up');
  assert.equal(s.of('close').length, 0);
  assert.equal(s.of('dial').length, 1);
  // another network than the socket's is a change, as without the gap
  s.send({ type: 'network', net: 'none' });
  const moved = s.send({ type: 'network', net: 'cellular' });
  assert.equal(closeOf(moved).reason, 'network changed');
});

test('row 6: a dial in flight is cancelled when the network goes; a person who opens a chat without a network gets one try at once', () => {
  const s = sim();
  s.send({ type: 'want', reason: 'selected', on: true });
  const fx = s.send({ type: 'network', net: 'none' });
  assert.ok(has(fx, 'cancelDial'));
  assert.equal(s.snap.cause, 'offline');
  const t = sim('none');
  assert.ok(has(t.send({ type: 'want', reason: 'selected', on: true }), 'dial'));
  assert.equal(t.snap.cause, 'offline');
  t.send({ type: 'dialFailed', epoch: 1 });
  assert.equal(has(t.tick(4999), 'dial'), false);
  t.send({ type: 'network', net: 'cellular' });
  assert.equal(t.of('dial').length, 2);
});

test('a socket opened while the system knew no network belongs to the network it names next', () => {
  const s = sim('none');
  s.bringUp(300);
  assert.equal(s.snap.state, 'up');
  s.settle(3000);
  s.autoPong = true;
  s.send({ type: 'network', net: 'wifi' });
  assert.equal(s.of('close').length, 0);
  s.settle(3000);
  assert.equal(closeOf(s.send({ type: 'network', net: 'cellular' })).reason, 'network changed');
  const t = sim('none');
  t.send({ type: 'want', reason: 'selected', on: true });
  assert.deepEqual(
    kinds(t.send({ type: 'network', net: 'wifi' })).filter((k) => k !== 'wake'),
    [],
    'a dial in flight goes on',
  );
});

test('row 8: at 300 ms a dial of 2.1 s fits inside the deadline and the round trip it measured scales the next ping', () => {
  const s = sim();
  s.send({ type: 'want', reason: 'selected', on: true });
  assert.equal((s.log[0].effect as { deadlineMs: number }).deadlineMs, 6000);
  s.tick(2100);
  s.send({ type: 'opened', epoch: 1, hello: HELLO });
  assert.equal(s.snap.state, 'up');
  const ping = s.send({ type: 'network', net: 'wifi' }).find((f) => f.type === 'ping') as Extract<LinkEffect, { type: 'ping' }>;
  assert.equal(ping.answerMs, 1200);
});

test('a slow link gets a longer dial deadline and ping answer; a very slow one is capped', () => {
  const s = sim();
  s.bringUp(5600);
  s.send({ type: 'foreground', awayMs: 100 });
  assert.equal((s.of('ping')[0].effect as { answerMs: number }).answerMs, 3200);
  const slow = sim();
  slow.bringUp();
  for (let i = 0; i < 12; i++) {
    const ping = slow.send({ type: 'foreground', awayMs: 100 }).find((f) => f.type === 'ping') as Extract<LinkEffect, { type: 'ping' }>;
    slow.tick(ping.answerMs - 1);
    slow.send({ type: 'pong', epoch: ping.epoch });
  }
  const ping = slow.send({ type: 'foreground', awayMs: 100 }).find((f) => f.type === 'ping') as Extract<LinkEffect, { type: 'ping' }>;
  assert.equal(ping.answerMs, 4000);
  slow.send({ type: 'network', net: 'cellular' });
  assert.equal((slow.of('dial').at(-1)!.effect as { deadlineMs: number }).deadlineMs, 20_000);
});

test('row 10: a stall: the budget and the ping drop the socket, the dial rides the stall and the link returns when it ends', () => {
  const s = stable();
  s.send({ type: 'waiting', on: true, queuedBytes: 0 });
  const stalledAt = s.now;
  s.tick(2500);
  assert.equal(s.of('close').at(-1)!.at, stalledAt + 2500);
  s.tick(3500);
  assert.equal(s.snap.state, 'down');
  s.send({ type: 'opened', epoch: s.lastDial(), hello: HELLO });
  assert.equal(s.snap.state, 'up');
  s.send({ type: 'progress' });
});

test('row 12: after a relay restart the first redial is spread over 1.5 s, and nothing says the session changed', () => {
  const waits: number[] = [];
  for (let seed = 1; seed <= 300; seed++) {
    const s = sim('wifi', seed);
    s.bringUp();
    s.settle(20_000);
    const at = s.now;
    s.send({ type: 'closed', epoch: s.lastDial(), code: 1012 });
    assert.equal(s.snap.state, 'down');
    s.tick(3000);
    waits.push(s.of('dial').at(-1)!.at - at);
  }
  assert.ok(waits.every((w) => w >= 0 && w < 1500));
  const mean = waits.reduce((a, b) => a + b, 0) / waits.length;
  assert.ok(mean > 600 && mean < 900, `mean ${mean}`);
});

test('row 13: a relay that is down is redialled with full jitter that doubles to a cap, and a link that drops at once keeps its failures', () => {
  const s = sim();
  s.send({ type: 'want', reason: 'selected', on: true });
  for (let i = 0; i < 8; i++) {
    s.send({ type: 'dialFailed', epoch: s.lastDial(), closeCode: 1006 });
    const failedAt = s.now;
    s.tick(5001);
    assert.equal(s.of('dial').length, i + 2);
    const gap = s.of('dial').at(-1)!.at - failedAt;
    assert.ok(gap >= 0 && gap < Math.max(1000, Math.min(5000, 500 * 2 ** i)) + 1, `gap ${i} = ${gap}`);
  }
  assert.equal(s.snap.cause, 'dialFailed');
  s.send({ type: 'opened', epoch: s.lastDial(), hello: HELLO });
  s.send({ type: 'closed', epoch: s.lastDial() });
  s.tick(5000);
  assert.equal(s.snap.state, 'down');
});

test('a dial that outlasts its deadline is abandoned, one macrotask after its wake', () => {
  const s = sim();
  s.send({ type: 'want', reason: 'selected', on: true });
  const fx = s.tick(6000);
  assert.deepEqual(
    kinds(fx).filter((k) => k === 'cancelDial'),
    ['cancelDial'],
  );
  assert.equal(s.snap.cause, 'dialFailed');
  s.tick(10_000);
  assert.ok(s.of('dial').length >= 2);
});

test('any frame that arrives while a ping is out answers it', () => {
  const s = stable();
  s.send({ type: 'foreground', awayMs: 1000 });
  assert.equal(s.snap.checking, true);
  s.send({ type: 'progress' });
  assert.equal(s.snap.checking, false);
  assert.deepEqual(
    kinds(s.tick(5000)).filter((k) => k === 'close'),
    [],
  );
});
