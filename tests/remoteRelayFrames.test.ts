// What a Mac sent and the relay has not confirmed goes again on the next connection (electron/remote/relayFrames.cjs), so a line that dies loses nothing.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { R, rig, withTimers } from './support/remote-relay-kit.ts';
import { deferred, tick } from './support/async-scenarios.ts';

const { RelayFrames, MAX_QUEUED, MAX_KEPT } = createRequire(import.meta.url)('../electron/remote/relayFrames.cjs');
const A = 'p_aaaaaaaa';
const B = 'p_bbbbbbbb';
const frame = (ctr: number, pair = A) => ({ pair, dir: 'm2p', ctr, nonce: 'AA==', box: 'AA==' });
const KEEPS = { acks: true };

/** An open connection to a relay that keeps frames. */
async function open(o: Parameters<typeof rig>[0] = {}) {
  const r = rig({ resend: true, ...o });
  r.client.start();
  await tick();
  r.sockets[0].hello([], KEEPS);
  const send = (...frames: ReturnType<typeof frame>[]) => frames.map((f) => r.client.sendFrame(f));
  /** The connection ends, and the next one opens. */
  const next = async (more: object = KEEPS) => {
    r.sockets.at(-1)!.serverClose(1006);
    mock.timers.tick(R.BACKOFF_MAX_MS);
    await tick();
    r.sockets.at(-1)!.hello([], more);
  };
  /** The frames of the last connection. */
  const went = () =>
    r.sockets
      .at(-1)!
      .sentOf('frame')
      .map((f: any) => `${f.pair[2]}${f.ctr}`);
  return { ...r, send, next, went };
}
const run = (fn: () => Promise<void>) => () => withTimers(fn);

test(
  'what the relay has not confirmed goes again first, in order; what waited meanwhile goes after it; what was confirmed stays',
  run(async () => {
    const r = await open();
    r.send(frame(1), frame(1, B), frame(2), frame(3));
    // the relay takes frames in order: this settles the first two of the pair, and nothing of another
    r.sockets[0].recv({ t: 'ack', pair: A, dir: 'm2p', ctr: 2, via: 'mailbox' });
    r.sockets[0].serverClose(1006);
    assert.deepEqual(r.send(frame(4)), ['queued']);
    mock.timers.tick(R.BACKOFF_MAX_MS);
    await tick();
    r.sockets[1].hello([], KEEPS);
    assert.deepEqual(r.went(), ['b1', 'a3', 'a4']);
    r.send(frame(5));
    // lost again before a word of the relay: all of it once more, in order
    await r.next();
    assert.deepEqual(r.went(), ['b1', 'a3', 'a4', 'a5']);
    r.sockets[2].recv({ t: 'ack', pair: A, dir: 'm2p', ctr: 5, via: 'consumed' });
    r.sockets[2].recv({ t: 'ack', pair: B, dir: 'm2p', ctr: 1, via: 'live' });
    await r.next();
    assert.deepEqual(r.went(), []);
    r.client.stop();
  }),
);

test(
  'a second connection that takes over from a dead one brings what the dead one swallowed',
  run(async () => {
    const r = await open();
    mock.timers.tick(R.PROBE_MS);
    r.send(frame(1), frame(2));
    mock.timers.tick(R.PROBE_MS);
    await tick();
    r.send(frame(3));
    r.sockets[1].hello([], KEEPS);
    r.send(frame(4));
    assert.deepEqual(
      [r.went(), r.states.slice(-3)],
      [
        ['a1', 'a2', 'a3', 'a4'],
        ['backoff', 'connecting', 'open'],
      ],
    );
    r.client.stop();
  }),
);

test(
  'a refused frame is not sent again: its counter may be used by another; a pair the relay does not know has none',
  run(async () => {
    const r = await open();
    const errors: any[] = [];
    r.client.on('error', (e: any) => errors.push([e.code, e.ctr]));
    r.send(frame(1), frame(2), frame(1, B), frame(2, B));
    // the relay could not store this one: it ends the connection and expects it again
    r.sockets[0].recv({ t: 'error', code: 'unavailable', pair: A, ctr: 2 });
    r.sockets[0].recv({ t: 'error', code: 'mailbox_full', pair: A, ctr: 1 });
    r.sockets[0].recv({ t: 'error', code: 'unknown_pair', pair: B });
    // a request that was refused too late to be waited for says nothing of the pair's frames
    r.sockets[0].recv({ t: 'error', code: 'push_failed', pair: A, rid: 'r99' });
    assert.deepEqual(errors, [
      ['unavailable', 2],
      ['mailbox_full', 1],
      ['unknown_pair', undefined],
      ['push_failed', undefined],
    ]);
    await r.next();
    assert.deepEqual(r.went(), ['a2']);
    r.client.stop();
  }),
);

test(
  'not kept: a pairing hello, a frame given to a relay that would deliver it twice, and any frame of a client whose sessions start over',
  run(async () => {
    const r = await open();
    r.send(frame(0), frame(1));
    r.sockets[0].serverClose(1006);
    r.send(frame(0), frame(2));
    mock.timers.tick(R.BACKOFF_MAX_MS);
    await tick();
    // this relay does not keep frames: only what no relay has seen goes
    r.sockets[1].hello();
    assert.deepEqual(r.went(), ['a0', 'a2']);
    r.send(frame(3));
    await r.next();
    assert.deepEqual(r.went(), []);
    r.client.stop();

    const lane = await open({ resend: false });
    lane.send(frame(1));
    await lane.next();
    assert.deepEqual(lane.went(), []);
    lane.client.stop();
  }),
);

test(
  'a stop forgets them',
  run(async () => {
    const r = await open();
    r.send(frame(1));
    r.client.stop();
    r.client.start();
    await tick();
    r.sockets[1].hello([], KEEPS);
    assert.deepEqual(r.went(), []);
    r.client.stop();
  }),
);

test('so many are kept, by number and by size: the oldest sent ones make room, also for what waits; what waits is never given up for something newer', () => {
  const frames = new RelayFrames(true);
  for (let i = 1; i <= MAX_QUEUED + 2; i++) frames.sent(frame(i), `t${i}`);
  // the last word of a turn, said while the line is down
  assert.equal(frames.wait(frame(999), 'last word'), true);
  const again = frames.opened(true);
  assert.deepEqual([again.length, again[0], again.at(-1)], [MAX_QUEUED, 't4', 'last word']);
  frames.clear();
  for (let i = 1; i <= MAX_QUEUED; i++) assert.equal(frames.wait(frame(i), `w${i}`), true);
  assert.equal(frames.wait(frame(999), 'one too many'), false);
  assert.equal(frames.opened(true)[0], 'w1');
  frames.clear();
  const big = 'x'.repeat(MAX_KEPT / 2);
  for (let i = 1; i <= 3; i++) frames.sent(frame(i), `${i}${big.slice(1)}`);
  assert.deepEqual(
    frames.opened(true).map((t: string) => t[0]),
    ['2', '3'],
  );
});

test('a phone that may miss something is named once, when a connection has opened; one whose frames arrived after all is not', () => {
  const frames = new RelayFrames(true);
  for (let i = 1; i <= MAX_QUEUED + 2; i++) frames.sent(frame(i, i % 2 ? A : B), 't');
  // 1 of A and 2 of B had to go; a later confirmation says that A's arrived
  frames.settled(A, 5);
  assert.deepEqual(frames.holes(), [B]);
  assert.deepEqual(frames.holes(), []);
  // a frame that could not even wait is lost for certain: no confirmation takes that back
  frames.clear();
  for (let i = 1; i <= MAX_QUEUED + 1; i++) frames.wait(frame(i), 't');
  frames.settled(A, 5000);
  assert.deepEqual(frames.holes(), [A]);
  frames.wait(frame(1), 't');
  frames.clear();
  assert.deepEqual(frames.holes(), []);
});

test(
  'the listeners hear of it after the connection has opened',
  run(async () => {
    const r = await open();
    const heard: string[] = [];
    r.client.on('missed', (pair: string) => heard.push(`${r.client.state} ${pair}`));
    for (let i = 1; i <= R.MAX_QUEUED + 1; i++) r.send(frame(i));
    assert.deepEqual(heard, []);
    await r.next();
    assert.deepEqual(heard, [`open ${A}`]);
    await r.next();
    assert.equal(heard.length, 1);
    r.client.stop();
  }),
);

test(
  'a backlog that shrinks is a sign of life: a second connection that was only planned is not made',
  run(async () => {
    const r = await open();
    const [first] = r.sockets as any[];
    const token = deferred<string>();
    (r.client as any).o.getToken = () => token.promise;
    mock.timers.tick(R.PROBE_MS);
    first.bufferedAmount = 500;
    // the first look at a backlog says nothing yet; one that stands still is asked, then doubted
    for (let i = 0; i < 3; i++) mock.timers.tick(R.PROBE_MS);
    await tick();
    first.bufferedAmount = 200;
    mock.timers.tick(R.PROBE_MS);
    token.resolve('late');
    await tick();
    assert.deepEqual([r.sockets.length, first.closed, r.client.state], [1, [], 'open']);
    r.client.stop();
  }),
);
