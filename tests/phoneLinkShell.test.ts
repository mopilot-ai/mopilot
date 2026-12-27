// The link shell with a model relay: one live socket, aborted dials, old epochs ignored, and a transport that throws, never answers or answers late.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLink } from '../mobile/src/link.ts';
import { rig, type RigSocket } from './support/linkRig.ts';

const open = async (o: Parameters<typeof rig>[0] = {}) => {
  const t = rig(o);
  const link = createLink<RigSocket>(t.deps);
  link.event({ type: 'want', reason: 'selected', on: true });
  await t.advance(o.dialMs ?? 600);
  return { t, link };
};
/** The states the link was in, one entry per change of state. */
const states = (link: { subscribe(fn: (s: { state: string }) => void): () => void }) => {
  const seen: string[] = [];
  link.subscribe((s) => seen.at(-1) !== s.state && seen.push(s.state));
  return seen;
};

test('wanting the link dials once; the hello comes out of onUp before anyone relinks; the socket is the live one', async () => {
  const t = rig();
  const link = createLink<RigSocket>(t.deps);
  const seen = states(link);
  const ups: unknown[] = [];
  link.onUp((hello) => ups.push(hello));
  assert.equal(link.socket(), null);
  link.event({ type: 'want', reason: 'selected', on: true });
  await t.advance(600);
  assert.equal(link.snapshot().state, 'up');
  assert.deepEqual(seen, ['down', 'up']);
  assert.equal(ups.length, 1);
  assert.equal(link.socket(), t.sockets[0]);
  assert.equal(t.dials.length, 1);
});

test('oneSocketOnly: every drop closes the old socket before the new one lives, whatever caused it', async () => {
  const { t, link } = await open();
  for (const net of ['cellular', 'wifi', 'cellular'] as const) {
    t.net = net;
    link.event({ type: 'network', net });
    for (let i = 0; i < 12; i++) {
      await t.advance(100);
      assert.ok(t.live().length <= 1);
    }
  }
  link.event({ type: 'foreground', awayMs: 60_000 });
  await t.advance(2000);
  assert.equal(t.live().length, 1);
  assert.ok(t.sockets.length >= 3);
  assert.equal(link.socket(), t.live()[0]);
});

test('row 5 and 11: a dial that never answers is cancelled when the network changes and the new one lands at once', async () => {
  const { t, link } = await open();
  t.blackhole = true;
  t.net = 'cellular';
  link.event({ type: 'network', net: 'cellular' });
  await t.advance(3000);
  assert.equal(link.snapshot().state, 'down');
  t.blackhole = false;
  t.net = 'wifi';
  link.event({ type: 'network', net: 'wifi' });
  await t.advance(600);
  assert.equal(link.snapshot().state, 'up');
  assert.equal(t.live().length, 1);
  assert.equal(link.socket(), t.live()[0]);
});

test('a dial that answers after it was cancelled has its socket closed, not kept', async () => {
  const { t, link } = await open({ dialMs: 800 });
  t.answerAfterAbort = true;
  t.net = 'cellular';
  link.event({ type: 'network', net: 'cellular' });
  await t.advance(400);
  t.net = 'none';
  link.event({ type: 'network', net: 'none' });
  await t.advance(2000);
  assert.equal(t.live().length, 0);
  assert.equal(link.socket(), null);
  assert.equal(link.snapshot().cause, 'offline');
  t.dialFailure = { closeCode: 1006 };
  t.net = 'wifi';
  link.event({ type: 'network', net: 'wifi' });
  await t.advance(300);
  t.net = 'none';
  link.event({ type: 'network', net: 'none' });
  await t.advance(2000);
  assert.equal(link.snapshot().cause, 'offline');
  assert.equal(t.live().length, 0);
});

test('a dial the reducer no longer wants (an older epoch finishing late) is closed', async () => {
  const t = rig({ dialMs: 100 });
  const link = createLink<RigSocket>(t.deps);
  link.event({ type: 'want', reason: 'selected', on: true });
  link.event({ type: 'want', reason: 'selected', on: false });
  await t.advance(300);
  assert.equal(t.live().length, 0);
  assert.equal(link.snapshot().state, 'idle');
});

test('a dial that never answers is abandoned at its deadline and tried again', async () => {
  const t = rig();
  t.blackhole = true;
  const link = createLink<RigSocket>(t.deps);
  link.event({ type: 'want', reason: 'selected', on: true });
  await t.advance(6000);
  assert.equal(link.snapshot().cause, 'dialFailed');
  t.blackhole = false;
  await t.advance(8000);
  assert.equal(link.snapshot().state, 'up');
  assert.ok(t.dials.length >= 2);
});

test('a transport that throws: in dial, in ping, in close; the link goes on', async () => {
  const t = rig();
  t.throwOn.add('dial');
  const link = createLink<RigSocket>(t.deps);
  link.event({ type: 'want', reason: 'selected', on: true });
  await t.advance(3000);
  assert.equal(link.snapshot().cause, 'dialFailed');
  t.throwOn.clear();
  await t.advance(8000);
  assert.equal(link.snapshot().state, 'up');
  t.throwOn.add('ping').add('close');
  link.event({ type: 'foreground', awayMs: 500 });
  await t.advance(200);
  assert.equal(link.snapshot().state, 'down');
  t.throwOn.clear();
  await t.advance(8000);
  assert.equal(link.snapshot().state, 'up');
  assert.equal(t.live().length, 1);
});

test('a ping on a socket that is gone closes the link; a ping nobody answers is a verdict one macrotask after its wake', async () => {
  const { t, link } = await open();
  t.halfOpen = true;
  link.event({ type: 'foreground', awayMs: 500 });
  await t.advance(900);
  assert.equal(link.snapshot().state, 'up');
  await t.advance(300);
  assert.equal(link.snapshot().cause === 'checkFailed' || link.snapshot().state === 'down', true);
  t.halfOpen = false;
  await t.advance(3000);
  assert.equal(link.snapshot().state, 'up');
  t.sockets[0].open = true;
  assert.equal(t.live().length, 2);
});

test('row 29: the answer was delivered but the page was busy: the timer fires first, the message is read before the verdict', async () => {
  const { t, link } = await open();
  link.event({ type: 'foreground', awayMs: 500 });
  const before = t.sockets.length;
  t.jump(1800);
  await t.advance(0);
  assert.equal(link.snapshot().state, 'up');
  assert.equal(link.snapshot().checking, false);
  assert.equal(t.sockets.length, before);
});

test('an answer that comes after the verdict is ignored', async () => {
  const { t, link } = await open();
  t.pingDelay = () => 1600;
  link.event({ type: 'foreground', awayMs: 500 });
  await t.advance(1100);
  assert.equal(link.snapshot().state, 'down');
  await t.advance(3000);
  assert.equal(link.snapshot().state, 'up');
  assert.equal(link.snapshot().checking, false);
});

test('events from an older epoch never change the state: a late close, progress or incoming message from a socket that was replaced', async () => {
  const { t, link } = await open();
  const old = t.sockets[0];
  link.event({ type: 'network', net: 'cellular' });
  t.net = 'cellular';
  await t.advance(2500);
  const was = JSON.stringify(link.snapshot());
  old.hooks.closed(1006);
  old.hooks.progress();
  old.hooks.incoming(1_000_000);
  await t.advance(0);
  assert.equal(JSON.stringify(link.snapshot()), was);
  assert.equal(link.socket(), t.sockets[1]);
});

test('a close by the relay is a drop: a redial, the socket slot cleared, nothing left open', async () => {
  const { t, link } = await open();
  const first = t.sockets[0];
  first.open = false;
  first.hooks.closed(1012);
  assert.equal(link.socket(), null);
  assert.equal(link.snapshot().state, 'down');
  await t.advance(2500);
  assert.equal(link.snapshot().state, 'up');
  assert.notEqual(link.socket(), first);
});

test('progress on the live socket resets the silence budget; on a stale one it is ignored', async () => {
  const { t, link } = await open();
  link.event({ type: 'waiting', on: true, queuedBytes: 0 });
  t.halfOpen = true;
  for (let i = 0; i < 6; i++) {
    await t.advance(1000);
    t.sockets[0].hooks.progress();
  }
  assert.equal(link.snapshot().state, 'up');
  link.event({ type: 'progress' });
  await t.advance(3500);
  assert.equal(link.snapshot().state, 'down');
});

test('a large message the relay announces on the live socket gives the silence the time it needs', async () => {
  const { t, link } = await open();
  link.event({ type: 'waiting', on: true, queuedBytes: 0 });
  t.halfOpen = true;
  t.sockets[0].hooks.incoming(32_000);
  await t.advance(3000);
  assert.equal(t.pings, 0, 'the silence waits 2 s longer than its 1.5 s');
  await t.advance(600);
  assert.equal(t.pings, 1);
  assert.equal(link.snapshot().state, 'up');
});

test('what the relay says about a computer is told as such: it does not keep the idle question at its short time', async () => {
  const idleAfterLastWord = async (event: boolean) => {
    const { t } = await open();
    for (let i = 0; i < 14; i++) {
      await t.advance(5000);
      if (event) t.sockets[0].hooks.progress(true);
      else t.sockets[0].hooks.progress();
    }
    const pings = t.pings;
    let waited = 0;
    while (t.pings === pings) {
      await t.advance(1000);
      waited += 1000;
    }
    return waited;
  };
  assert.equal(await idleAfterLastWord(false), 10_000);
  assert.equal(await idleAfterLastWord(true), 30_000);
});

test('row 17 and 12: a renewal that fails is retried and the socket stays; a 401 halts the link and says so', async () => {
  const t = rig();
  t.tokenTtl = 200_000;
  const link = createLink<RigSocket>(t.deps);
  const halts: string[] = [];
  link.onHalt((r) => halts.push(r));
  link.event({ type: 'want', reason: 'selected', on: true });
  await t.advance(600);
  await t.advance(140_000);
  assert.equal(t.renewals.length, 1);
  t.renewals[0](new Error('network'));
  await t.flush();
  await t.advance(3000);
  assert.ok(t.renewals.length >= 2);
  assert.equal(link.snapshot().state, 'up');
  t.renewals.at(-1)!({ expiresAt: 900_000 });
  await t.flush();
  await t.advance(60_000);
  assert.equal(link.snapshot().state, 'up');
  const before = t.renewals.length;
  await t.advance(900_000 - 60_000 - t.now + 10);
  assert.ok(t.renewals.length > before);
  const reject = t.renewals.at(-1)! as (v: unknown) => void;
  reject(Object.assign(new Error('401'), { unauthorized: true }));
  await t.flush();
  await t.advance(0);
  assert.deepEqual(halts, ['unauthorized']);
  assert.equal(link.snapshot().state, 'idle');
  assert.equal(t.live().length, 0);
});

test('a dial that learns the pair is gone halts the link; a refusal carries its code', async () => {
  const t = rig();
  const link = createLink<RigSocket>(t.deps);
  const halts: string[] = [];
  link.onHalt((r) => halts.push(r));
  t.dialFailure = { halt: 'notJoined' };
  link.event({ type: 'want', reason: 'selected', on: true });
  await t.advance(700);
  assert.deepEqual(halts, ['notJoined']);
  const u = rig();
  const refused = createLink<RigSocket>(u.deps);
  u.dialFailure = { refusal: 'account_limit' };
  refused.event({ type: 'want', reason: 'selected', on: true });
  await u.advance(700);
  assert.equal(refused.snapshot().cause, 'refused');
  const plain = rig();
  const oddly = createLink<RigSocket>({ ...plain.deps, transport: { ...plain.transport, dial: () => Promise.reject('nope') } });
  oddly.event({ type: 'want', reason: 'selected', on: true });
  await plain.advance(100);
  assert.equal(oddly.snapshot().cause, 'dialFailed');
});

test('subscribers: a throwing one does not stop the link, an unsubscribed one hears nothing more', async () => {
  const t = rig();
  const link = createLink<RigSocket>(t.deps);
  const heard: string[] = [];
  link.subscribe(() => {
    throw new Error('subscriber');
  });
  link.onUp(() => {
    throw new Error('up');
  });
  const stop = link.subscribe((s) => heard.push(s.state));
  link.event({ type: 'want', reason: 'selected', on: true });
  stop();
  await t.advance(700);
  assert.equal(link.snapshot().state, 'up');
  assert.deepEqual(heard, ['down']);
  const off = link.onUp(() => assert.fail('removed'));
  off();
});

test('stop() cancels the dial and the timer, closes the socket, and ignores everything after it', async () => {
  const mid = rig();
  const dialing = createLink<RigSocket>(mid.deps);
  dialing.event({ type: 'want', reason: 'selected', on: true });
  dialing.stop();
  await mid.advance(2000);
  assert.equal(mid.live().length, 0);
  const { t, link } = await open();
  const sock = t.sockets[0];
  link.stop();
  link.stop();
  assert.equal(sock.open, false);
  assert.equal(link.socket(), null);
  link.event({ type: 'foreground', awayMs: 60_000 });
  sock.hooks.closed(1006);
  await t.advance(60_000);
  assert.equal(t.dials.length, 1);
  const failing = rig();
  failing.dialFailure = { closeCode: 1006 };
  const link2 = createLink<RigSocket>(failing.deps);
  link2.event({ type: 'want', reason: 'selected', on: true });
  link2.stop();
  await failing.advance(5000);
  assert.equal(failing.dials.length, 1);
});

test('row 31: NetInfo flapping three times 400 ms apart gives one dial and one up', async () => {
  const { t, link } = await open();
  const dials = t.dials.length;
  const seen = states(link);
  for (const net of ['cellular', 'wifi', 'cellular'] as const) {
    t.net = net;
    link.event({ type: 'network', net });
    await t.advance(400);
  }
  await t.advance(3000);
  assert.equal(t.dials.length, dials + 1);
  assert.deepEqual(seen, ['down', 'up']);
  assert.equal(t.live().length, 1);
});

test('row 7 and 6: no network event after airplane mode: a waiting link finds the loss in about 2.5 s on any seed', async () => {
  const found: number[] = [];
  for (let seed = 1; seed <= 20; seed++) {
    const { t, link } = await open({ seed, rttMs: 20 });
    await t.advance(20_000);
    t.halfOpen = true;
    link.event({ type: 'waiting', on: true, queuedBytes: 0 });
    const start = t.now;
    while (link.snapshot().state === 'up' && t.now - start < 12_000) await t.advance(50);
    found.push(t.now - start);
  }
  assert.ok(
    found.every((f) => f <= 5000),
    `worst ${Math.max(...found)}`,
  );
  const mean = found.reduce((a, b) => a + b, 0) / found.length;
  assert.ok(mean >= 2400 && mean <= 3300, `mean ${mean}`);
});

test('row 28: a link of 800 ms and 2 to 5 percent loss is falsely declared dead less than once an hour', async () => {
  let deaths = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const t = rig({ seed, dialMs: 5600, rttMs: 800 });
    // a lost segment is sent again after the retransmission wait, which costs 2 round trips or 1 s
    t.pingDelay = () => {
      let delay = 800;
      while (t.rand() < 0.05) delay += 1600;
      return delay;
    };
    const link = createLink<RigSocket>(t.deps);
    link.event({ type: 'want', reason: 'selected', on: true });
    await t.advance(5600);
    for (let i = 0; i < 60; i++) await t.advance(60_000);
    deaths += t.sockets.length - 1;
  }
  assert.ok(deaths / 20 < 1, `${deaths / 20} false deaths an hour`);
});

test('a relay that closes with 1012 comes back with nothing drawn: the outage is far under the reveal delay', async () => {
  const { t, link } = await open();
  await t.advance(20_000);
  const seen = states(link);
  t.sockets[0].open = false;
  t.sockets[0].hooks.closed(1012);
  await t.advance(2200);
  assert.equal(link.snapshot().state, 'up');
  assert.deepEqual(seen, ['down', 'up']);
  assert.ok(link.snapshot().upSince! - 20_600 < 2200);
});

test('a socket that reports its own close from inside close() is read after the batch that closed it', async () => {
  const { t, link } = await open();
  t.closeEchoes = true;
  t.net = 'cellular';
  link.event({ type: 'network', net: 'cellular' });
  await t.advance(3000);
  assert.equal(link.snapshot().state, 'up');
  assert.equal(t.live().length, 1);
  assert.equal(link.socket(), t.live()[0]);
});

test('a subscriber that reads the socket or pings from its callback when the link goes up finds the live socket', async () => {
  const t = rig();
  const link = createLink<RigSocket>(t.deps);
  const seen: Array<RigSocket | null> = [];
  link.subscribe((s) => {
    if (s.state !== 'up') return;
    seen.push(link.socket());
    link.event({ type: 'foreground', awayMs: 0 });
    link.event({ type: 'network', net: 'wifi' });
  });
  link.event({ type: 'want', reason: 'selected', on: true });
  await t.advance(600);
  assert.equal(link.snapshot().state, 'up');
  assert.equal(seen[0], t.sockets[0]);
  assert.equal(link.socket(), t.sockets[0]);
  assert.equal(t.live().length, 1);
});
