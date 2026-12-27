// The phone link reducer on a fake clock, part two: token renewal, halts, verdict timing, refusals, background parking, late wakes and determinism (rows 17, 29).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REFUSAL_BASE_MS as SHARED_BASE, REFUSAL_CAP_MS as SHARED_CAP, refusalWait } from '../shared/remote/relayRefusal.mjs';
import { HELLO, sim } from './support/linkRig.ts';
import {
  initialLinkModel,
  reduce,
  silenceBudgetMs,
  snapshotOf,
  REFUSAL_BASE_MS,
  REFUSAL_CAP_MS,
  REST_MS,
  type LinkEffect,
  type LinkEvent,
} from '../mobile/src/linkReducer.ts';

const kinds = (fx: LinkEffect[]) => fx.map((f) => f.type);
const has = (fx: LinkEffect[], type: LinkEffect['type']) => fx.some((f) => f.type === type);
const closeOf = (fx: LinkEffect[]) => fx.find((f) => f.type === 'close') as Extract<LinkEffect, { type: 'close' }>;
const stable = () => {
  const s = sim();
  s.bringUp();
  s.settle(20_000);
  return s;
};

test('row 17: a failed token renewal is retried in place with backoff until the token and the relay grace are gone', () => {
  const s = sim();
  s.bringUp(600, { ...HELLO, tokenExpiresAt: 400_000 });
  s.settle(339_400);
  assert.equal(s.of('renewToken').length, 1);
  assert.equal(s.of('renewToken')[0].at, 340_000);
  for (let i = 0; i < 6; i++) {
    s.send({ type: 'tokenFailed' });
    s.settle(5000);
  }
  assert.ok(s.of('renewToken').length >= 4);
  assert.equal(s.snap.state, 'up');
  s.send({ type: 'tokenRenewed', expiresAt: 900_000 });
  s.settle(10_000);
  assert.equal(s.snap.state, 'up');
  assert.equal(s.of('close').length, 0);
});

test('row 17: with no renewal ever succeeding the socket is replaced once the relay grace is over', () => {
  const s = sim();
  s.bringUp(600, { ...HELLO, tokenExpiresAt: 100_000 });
  s.autoPong = true;
  while (s.snap.state === 'up' && s.now < 300_000) {
    s.tick(1000);
    if (s.snap.state === 'up') s.send({ type: 'tokenFailed' });
  }
  assert.equal(s.snap.state, 'down');
  assert.ok(s.now >= 160_000 && s.now <= 161_000, `closed at ${s.now}`);
  assert.deepEqual(
    s.of('close').map((c) => c.effect.code),
    [4003],
  );
  assert.ok(s.of('dial').length >= 2);
});

test('renewal waits: one second at the soonest, ten minutes at the latest, a minute before expiry otherwise', () => {
  const soon = sim();
  soon.bringUp(600, { ...HELLO, tokenExpiresAt: 30_000 });
  soon.settle(1000);
  assert.equal(soon.of('renewToken')[0].at, 1600);
  const far = sim();
  far.bringUp(600, { ...HELLO, tokenExpiresAt: 99_000_000 });
  far.settle(600_000);
  assert.equal(far.of('renewToken')[0].at, 600_600);
});

test('a renewal nobody answers counts as failed after its wait; a late answer is still taken; strays are ignored', () => {
  const s = sim();
  s.bringUp(600, { ...HELLO, tokenExpiresAt: 200_000 });
  s.settle(140_000);
  assert.equal(s.of('renewToken').length, 1);
  s.settle(15_100);
  assert.ok(s.of('renewToken').length >= 2);
  s.send({ type: 'tokenRenewed', expiresAt: 900_000 });
  assert.equal(s.snap.state, 'up');
  const before = s.log.length;
  s.send({ type: 'tokenRenewed', expiresAt: 1_000_000 });
  s.send({ type: 'tokenFailed' });
  assert.equal(s.log.length, before);
});

test('a 401 on renewal halts the link, a dial that learns the pair is gone halts it, and wanting again restarts it', () => {
  const s = sim();
  s.bringUp(600, { ...HELLO, tokenExpiresAt: 200_000 });
  s.settle(140_000);
  const fx = s.send({ type: 'tokenFailed', unauthorized: true });
  assert.deepEqual(
    fx.filter((f) => f.type === 'halt'),
    [{ type: 'halt', reason: 'unauthorized' }],
  );
  assert.equal(s.snap.state, 'idle');
  assert.equal(has(s.tick(60_000), 'dial'), false);
  s.send({ type: 'want', reason: 'selected', on: true });
  assert.equal(s.snap.state, 'down');
  const fx2 = s.send({ type: 'dialFailed', epoch: s.lastDial(), halt: 'notJoined' });
  assert.ok(fx2.some((f) => f.type === 'halt' && f.reason === 'notJoined'));
  assert.equal(s.snap.state, 'idle');
});

test('row 29: a verdict is taken one macrotask after its wake, so a pong already delivered wins', () => {
  const s = stable();
  const ping = s.send({ type: 'foreground', awayMs: 2000 }).find((f) => f.type === 'ping') as Extract<LinkEffect, { type: 'ping' }>;
  s.jump(1800);
  assert.deepEqual(kinds(s.fire()), ['wake']);
  s.send({ type: 'pong', epoch: ping.epoch });
  assert.deepEqual(kinds(s.fire()), ['wake']);
  assert.equal(s.snap.state, 'up');
  assert.equal(s.of('close').length, 0);
  const slow = stable();
  slow.send({ type: 'foreground', awayMs: 2000 });
  slow.jump(1800);
  slow.fire();
  assert.ok(has(slow.fire(), 'close'));
});

test('row 29: a wake before the deadline changes nothing and asks to be woken again', () => {
  const s = stable();
  s.send({ type: 'foreground', awayMs: 2000 });
  const fx = s.send({ type: 'wake' });
  assert.deepEqual(kinds(fx), ['wake']);
});

test('row 31: three network reports 400 ms apart give one dial and one up; the held ones are judged when the second ends', () => {
  const s = stable();
  s.send({ type: 'network', net: 'cellular' });
  const dials = s.of('dial').length;
  s.tick(400);
  s.send({ type: 'network', net: 'wifi' });
  s.tick(400);
  s.send({ type: 'network', net: 'cellular' });
  s.tick(300);
  assert.equal(s.of('dial').length, dials);
  s.send({ type: 'opened', epoch: s.lastDial(), hello: HELLO });
  s.tick(2000);
  assert.equal(s.of('dial').length, dials);
  assert.equal(s.snap.state, 'up');
});

test('a held report acts when its second ends if the type then differs from the one the dial started with', () => {
  const s = stable();
  s.send({ type: 'network', net: 'cellular' });
  const first = s.lastDial();
  s.tick(400);
  s.send({ type: 'network', net: 'wifi' });
  const fx = s.tick(700);
  assert.deepEqual(fx.filter((f) => f.type === 'cancelDial').length, 1);
  assert.ok(s.lastDial() > first);
});

test('the link never holds two sockets: a dial answered for an older epoch is ignored', () => {
  const s = sim();
  s.send({ type: 'want', reason: 'selected', on: true });
  const first = s.lastDial();
  s.send({ type: 'network', net: 'cellular' });
  s.tick(1000);
  s.send({ type: 'network', net: 'wifi' });
  s.send({ type: 'opened', epoch: first, hello: HELLO });
  assert.equal(s.snap.state, 'down');
  s.send({ type: 'dialFailed', epoch: first });
  s.send({ type: 'closed', epoch: first });
  s.send({ type: 'pong', epoch: first });
  assert.equal(s.snap.state, 'down');
});

test('each missed ping doubles the patience for the next answers, up to 16 times, for a minute; an answer ends it', () => {
  const s = stable();
  /** A question the link asks on return that nobody answers: the socket is dropped and the next one opens after its dial. */
  const miss = (): number => {
    const ping = s.send({ type: 'foreground', awayMs: 100 }).find((f) => f.type === 'ping') as Extract<LinkEffect, { type: 'ping' }>;
    const dials = s.of('dial').length;
    s.tick(ping.answerMs);
    while (s.of('dial').length === dials) s.tick(100);
    s.send({ type: 'opened', epoch: s.lastDial(), hello: HELLO });
    return ping.answerMs;
  };
  const asked = [miss(), miss(), miss(), miss(), miss(), miss()];
  assert.deepEqual(asked, [1000, 2000, 4000, 8000, 16_000, 16_000]);
  const p = s.send({ type: 'foreground', awayMs: 100 }).find((f) => f.type === 'ping') as Extract<LinkEffect, { type: 'ping' }>;
  assert.equal(p.answerMs, 16_000);
  s.send({ type: 'pong', epoch: p.epoch });
  const after = s.send({ type: 'foreground', awayMs: 100 }).find((f) => f.type === 'ping') as Extract<LinkEffect, { type: 'ping' }>;
  assert.equal(after.answerMs, 1000, 'an answer ends the patience at once');
});

test('the extra patience after a missed ping lasts a minute and is forgotten after it', () => {
  const answerAfter = (quiet: number) => {
    const s = stable();
    const ping = s.send({ type: 'foreground', awayMs: 100 }).find((f) => f.type === 'ping') as Extract<LinkEffect, { type: 'ping' }>;
    const dials = s.of('dial').length;
    s.tick(ping.answerMs);
    while (s.of('dial').length === dials) s.tick(100);
    s.send({ type: 'opened', epoch: s.lastDial(), hello: HELLO });
    s.jump(quiet);
    return (s.send({ type: 'foreground', awayMs: 100 }).find((f) => f.type === 'ping') as Extract<LinkEffect, { type: 'ping' }>).answerMs;
  };
  assert.equal(answerAfter(55_000), 2000);
  assert.equal(answerAfter(60_000), 1000);
});

test('a link that stays up 10 s forgets its failures; one that accepts and drops keeps growing its wait', () => {
  const s = sim();
  s.bringUp();
  s.send({ type: 'closed', epoch: 1 });
  s.tick(1100);
  s.send({ type: 'opened', epoch: s.lastDial(), hello: HELLO });
  s.send({ type: 'closed', epoch: s.lastDial() });
  s.tick(2100);
  s.send({ type: 'opened', epoch: s.lastDial(), hello: HELLO });
  s.settle(10_000);
  const at = s.now;
  s.send({ type: 'network', net: 'cellular' });
  assert.equal(s.of('dial').at(-1)!.at, at);
});

test("refusal waits follow the relay's own rule and nothing but the want ends them early", () => {
  for (const code of [4503, 4429, 4403] as const) {
    const s = sim();
    s.send({ type: 'want', reason: 'selected', on: true });
    s.send({ type: 'dialFailed', epoch: 1, refusalCode: code });
    assert.equal(s.snap.cause, 'refused');
    s.send({ type: 'network', net: 'cellular' });
    s.tick(2000);
    s.send({ type: 'foreground', awayMs: 60_000 });
    s.send({ type: 'network', net: 'none' });
    s.send({ type: 'network', net: 'wifi' });
    assert.equal(s.snap.cause, 'refused');
    s.tick(REFUSAL_BASE_MS / 2 - 2001);
    assert.equal(s.of('dial').length, 1);
    while (s.of('dial').length === 1) s.tick(100);
    assert.equal(s.of('dial').length, 2);
    assert.ok(s.of('dial')[1].at >= REFUSAL_BASE_MS / 2 && s.of('dial')[1].at <= REFUSAL_BASE_MS);
  }
  assert.equal(REFUSAL_BASE_MS, SHARED_BASE);
  assert.equal(REFUSAL_CAP_MS, SHARED_CAP);
  assert.equal(refusalWait(0, 0), REFUSAL_BASE_MS / 2);
});

test('refusals double to five minutes, a busy relay (1013) waits the same, and an opened dial forgets them', () => {
  const s = sim();
  s.send({ type: 'want', reason: 'selected', on: true });
  for (let i = 0; i < 7; i++) {
    const at = s.now;
    s.send({ type: 'dialFailed', epoch: s.lastDial(), closeCode: i % 2 ? 1013 : 4503 });
    assert.equal(s.snap.cause, i % 2 ? 'busy' : 'refused');
    const n = s.of('dial').length;
    while (s.of('dial').length === n) s.tick(1000);
    const gap = s.of('dial').at(-1)!.at - at;
    const full = Math.min(REFUSAL_CAP_MS, REFUSAL_BASE_MS * 2 ** i);
    assert.ok(gap >= full / 2 && gap <= full + 1000, `gap ${i} ${gap} vs ${full}`);
  }
  s.send({ type: 'opened', epoch: s.lastDial(), hello: HELLO });
  s.send({ type: 'closed', epoch: s.lastDial(), code: 4429 });
  assert.equal(s.snap.cause, 'refused');
  const at = s.now;
  const n = s.of('dial').length;
  while (s.of('dial').length === n) s.tick(1000);
  assert.ok(s.of('dial').at(-1)!.at - at <= REFUSAL_BASE_MS + 1000);
});

test("a relay that closes a live socket with a refusal or busy code waits the relay's time", () => {
  for (const [code, cause] of [
    [4429, 'refused'],
    [1013, 'busy'],
  ] as const) {
    const s = stable();
    s.send({ type: 'closed', epoch: s.lastDial(), code });
    assert.equal(s.snap.cause, cause);
    const at = s.now;
    s.tick(REFUSAL_BASE_MS);
    assert.ok(s.of('dial').at(-1)!.at - at >= REFUSAL_BASE_MS / 2);
  }
});

test('a close during a dial is a failed dial; an offline failure is blamed on the network', () => {
  const s = sim();
  s.send({ type: 'want', reason: 'selected', on: true });
  s.send({ type: 'closed', epoch: 1, code: 1006 });
  assert.equal(s.snap.cause, 'dialFailed');
  s.send({ type: 'network', net: 'none' });
  assert.equal(s.snap.cause, 'offline');
  s.send({ type: 'closed', epoch: 99 });
  assert.equal(s.snap.cause, 'offline');
});

test('wants are reasons: the link runs while any is on and stops when the last goes; progress and waiting outside up do nothing', () => {
  const s = sim();
  s.send({ type: 'progress' });
  s.send({ type: 'want', reason: 'selected', on: true });
  s.send({ type: 'want', reason: 'selected', on: true });
  s.send({ type: 'want', reason: 'pairing', on: true });
  s.send({ type: 'waiting', on: true, queuedBytes: 5000 });
  s.send({ type: 'progress' });
  s.tick(600);
  s.send({ type: 'opened', epoch: 1, hello: HELLO });
  s.send({ type: 'want', reason: 'selected', on: false });
  assert.equal(s.snap.state, 'up');
  const fx = s.send({ type: 'want', reason: 'pairing', on: false });
  assert.equal(closeOf(fx).code, 1000);
  assert.equal(s.snap.state, 'idle');
  assert.deepEqual(kinds(s.send({ type: 'want', reason: 'x', on: false })), []);
  assert.equal(s.snap.downSince, null);
});

test('going to the background parks the link after 5 s, or after the send in flight ends, or at the 25 s watchdog; coming back dials at once', () => {
  const idle = stable();
  idle.send({ type: 'background' });
  assert.equal(has(idle.tick(4999), 'close'), false);
  assert.equal(closeOf(idle.tick(1)).reason, 'background');
  assert.equal(idle.snap.state, 'idle');
  assert.equal(has(idle.send({ type: 'network', net: 'cellular' }), 'dial'), false);
  idle.send({ type: 'want', reason: 'more', on: true });
  assert.equal(idle.snap.state, 'idle');
  const back = idle.send({ type: 'foreground', awayMs: 2000 });
  assert.ok(has(back, 'dial') && !has(back, 'ping'));

  const busy = stable();
  busy.send({ type: 'waiting', on: true, queuedBytes: 100 });
  busy.send({ type: 'background' });
  busy.autoPong = true;
  busy.tick(10_000);
  assert.equal(busy.snap.state, 'up');
  busy.send({ type: 'waiting', on: false, queuedBytes: 0 });
  assert.equal(busy.snap.state, 'up', 'the last answer came; the socket rests one second more');
  assert.equal(has(busy.tick(REST_MS - 1), 'close'), false);
  assert.equal(closeOf(busy.tick(1)).reason, 'background');
  assert.equal(busy.snap.state, 'idle');

  const watchdog = stable();
  watchdog.send({ type: 'waiting', on: true, queuedBytes: 100 });
  watchdog.send({ type: 'background' });
  watchdog.autoPong = true;
  assert.equal(has(watchdog.tick(24_999), 'close'), false);
  assert.ok(has(watchdog.tick(1), 'close'));

  const quick = stable();
  quick.send({ type: 'waiting', on: true, queuedBytes: 100 });
  quick.send({ type: 'background' });
  quick.tick(1000);
  quick.send({ type: 'waiting', on: false, queuedBytes: 0 });
  assert.equal(quick.snap.state, 'up');
  assert.ok(has(quick.tick(4000), 'close'));
});

test('a foreground inside the hold keeps the socket and applies the away rules; with nothing wanted it only clears the flags', () => {
  const s = stable();
  s.send({ type: 'background' });
  s.tick(2000);
  const ping = s.send({ type: 'foreground', awayMs: 2000 }).find((f) => f.type === 'ping') as Extract<LinkEffect, { type: 'ping' }>;
  assert.ok(ping);
  s.send({ type: 'pong', epoch: ping.epoch });
  s.autoPong = true;
  assert.equal(has(s.tick(10_000), 'close'), false);
  const none = sim();
  none.send({ type: 'background' });
  assert.deepEqual(kinds(none.send({ type: 'foreground', awayMs: 99_999 })), []);
});

test('a foreground while the link is down dials without waiting for the backoff; a dial in flight is left alone', () => {
  const s = sim();
  s.send({ type: 'want', reason: 'selected', on: true });
  assert.deepEqual(kinds(s.send({ type: 'foreground', awayMs: 100 })), []);
  s.send({ type: 'dialFailed', epoch: 1, closeCode: 1006 });
  s.send({ type: 'dialFailed', epoch: 1, closeCode: 1006 });
  s.send({ type: 'foreground', awayMs: 100 });
  // the backoff is skipped; only the flap guard second after the last dial start remains
  assert.equal(s.of('dial').length, 1);
  s.tick(1000);
  assert.equal(s.of('dial').length, 2);
  assert.equal(s.snap.state, 'down');
});

test('a wake more than 5 s late counts as a return: close and dial; on time it does not', () => {
  const run = (events: LinkEvent[], ats: number[]) => {
    let m = initialLinkModel(0, 'wifi', 3);
    const out: LinkEffect[][] = [];
    events.forEach((e, i) => {
      const r = reduce(m, e, ats[i]);
      m = r.model;
      out.push(r.effects);
    });
    return { m, out };
  };
  const base: LinkEvent[] = [{ type: 'want', reason: 'selected', on: true }];
  const r = run([...base, { type: 'opened', epoch: 1, hello: HELLO }], [0, 600]);
  const armed = (r.out.flat().findLast((f) => f.type === 'wake') as { at: number }).at;
  const lateAt = armed + 5001;
  const woke = reduce(r.m, { type: 'wake' }, lateAt);
  assert.ok(has(woke.effects, 'close') && has(woke.effects, 'dial'));
  assert.equal(closeOf(woke.effects).reason, 'late wake');
  const bg = reduce(reduce(r.m, { type: 'background' }, 700).model, { type: 'wake' }, lateAt);
  assert.equal(has(bg.effects, 'close') && closeOf(bg.effects).reason === 'late wake', false);
  const onTime = reduce(r.m, { type: 'wake' }, armed + 5000);
  assert.equal(has(onTime.effects, 'close'), false);
});

test('a late wake or a long return during a refusal wait does not skip the wait', () => {
  const s = sim();
  s.send({ type: 'want', reason: 'selected', on: true });
  s.send({ type: 'dialFailed', epoch: 1, refusalCode: 4503 });
  s.tick(2000);
  s.send({ type: 'foreground', awayMs: 20_000 });
  assert.equal(s.of('dial').length, 1);
});

test('the same seed gives the same run, and the model never uses Math.random', () => {
  const run = (seed: number) => {
    const s = sim('wifi', seed);
    s.send({ type: 'want', reason: 'selected', on: true });
    for (let i = 0; i < 5; i++) {
      s.tick(1);
      s.send({ type: 'dialFailed', epoch: s.lastDial(), closeCode: 1006 });
      s.tick(6000);
    }
    return s.of('dial').map((d) => d.at);
  };
  const original = Math.random;
  Math.random = () => assert.fail('Math.random called');
  try {
    assert.deepEqual(run(5), run(5));
    assert.notDeepEqual(run(5), run(6));
  } finally {
    Math.random = original;
  }
  assert.equal(initialLinkModel(0, 'wifi').opaque, true);
  assert.equal(snapshotOf(initialLinkModel(3, 'none')).state, 'idle');
});

test('silenceBudgetMs: four round trips with a floor, queued bytes over the goodput, a cap', () => {
  assert.equal(silenceBudgetMs(null, 0, null), 1500);
  assert.equal(silenceBudgetMs(100, 0, null), 1500);
  assert.equal(silenceBudgetMs(800, 0, null), 3200);
  assert.equal(silenceBudgetMs(100, 1_000_000, 500_000), 3500);
  // nothing measured yet: a poor uplink is assumed
  assert.equal(silenceBudgetMs(100, 64_000, null), 3500);
  assert.equal(silenceBudgetMs(5000, 9_000_000, 1000), 20_000);
});

test('an account the relay has switched off (4423) halts the link, on a dial or on a live socket, and says why', () => {
  const dialed = sim();
  dialed.send({ type: 'want', reason: 'selected', on: true });
  const fx = dialed.send({ type: 'dialFailed', epoch: 1, refusalCode: 4423 });
  assert.deepEqual(
    fx.filter((f) => f.type === 'halt'),
    [{ type: 'halt', reason: 'disabled' }],
  );
  assert.equal(dialed.snap.state, 'idle');
  assert.equal(dialed.of('dial').length, 1);
  dialed.tick(600_000);
  assert.equal(dialed.of('dial').length, 1);
  // support may have switched it on again: coming back to the app asks once more
  dialed.send({ type: 'foreground', awayMs: 600_000 });
  assert.equal(dialed.of('dial').length, 2);

  const live = sim();
  live.bringUp();
  live.settle(20_000);
  const closed = live.send({ type: 'closed', epoch: live.lastDial(), code: 4423 });
  assert.deepEqual(
    closed.filter((f) => f.type === 'halt'),
    [{ type: 'halt', reason: 'disabled' }],
  );
  assert.equal(live.snap.state, 'idle');
});

test('every dial start keeps the flap guard second, including the redial after a failed dial', () => {
  const s = sim();
  s.send({ type: 'want', reason: 'selected', on: true });
  for (let i = 0; i < 12; i++) {
    s.send({ type: 'dialFailed', epoch: s.lastDial() });
    const n = s.of('dial').length;
    while (s.of('dial').length === n) s.tick(10);
  }
  const at = s.of('dial').map((d) => d.at);
  for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= 1000, `gap ${at[i] - at[i - 1]}`);
});
