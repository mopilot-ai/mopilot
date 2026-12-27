// Sealing order and backpressure of the phone channel: a counter is spent only once there is room, and frames reach the socket in counter order.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPhoneRelay } from '../shared/remote/phoneRelay.mjs';
import { createPhoneSession, MAX_UNACKED_BYTES, MAX_UNACKED_FRAMES } from '../shared/remote/phoneSession.mjs';
import { createCrypto } from '../shared/remote/crypto.mjs';
import { decodeFrame, decodeMessage, toHex } from '../shared/remote/envelope.mjs';
import { MAX_CHUNK } from '../shared/remote/schema.mjs';
import { ratchetsOver } from './support/ratchetsOver.ts';
import { deferred, prim } from './support/phonePairingFixture.ts';

const PAIR = 'p_12345678';

/** The real relay client over a slow fake socket: every frame is acknowledged `delayMs` after it was written (never, for `silent`). */
async function rig(o: { delayMs?: number; refuse?: (ctr: number) => boolean; unacked?: number[] } = {}) {
  const chain = prim.randomBytes(32);
  let pair: any = {
    tx: { ctr: 0, chain: toHex(chain) },
    rx: { ctr: 0, chain: toHex(chain) },
  };
  const wire: any[] = [];
  let open = 0,
    openBytes = 0,
    peakFrames = 0,
    peakBytes = 0,
    peakAhead = 0;
  const socket: any = {
    send(text: string) {
      const m = JSON.parse(text);
      wire.push(m);
      open++;
      openBytes += text.length;
      peakFrames = Math.max(peakFrames, open);
      peakBytes = Math.max(peakBytes, openBytes);
      // counters spent but not yet acknowledged: what the bound is meant to cap
      peakAhead = Math.max(peakAhead, pair.tx.ctr - (wire.length - open));
      setTimeout(() => {
        open--;
        openBytes -= text.length;
        const key = { pair: m.pair, dir: m.dir, ctr: m.ctr };
        socket.onmessage({
          data: JSON.stringify(o.refuse?.(m.ctr) ? { t: 'error', code: 'mailbox_full', ...key } : { t: 'ack', ...key }),
        });
      }, o.delayMs ?? 1);
    },
    close() {},
  };
  const relay = createPhoneRelay({
    open: () => socket,
    onFrame: () => {},
    onEvent: () => {},
    onClose: () => {},
  });
  const connect = relay.connect('wss://relay.example/v1/ws', 't');
  socket.onmessage({ data: JSON.stringify({ t: 'hello', acks: true }) });
  await connect;
  const session = createPhoneSession({
    prim,
    pairId: PAIR,
    vault: ratchetsOver(
      () => pair,
      (p) => (pair = p),
    ),
    send: (frame: any) => relay.send(frame).then(() => undefined),
    room: relay.room,
    onMessage: () => {},
  });
  return {
    session,
    wire,
    spent: () => pair.tx.ctr,
    chain,
    peaks: () => ({ peakFrames, peakBytes, peakAhead }),
  };
}

/** Opens the frames in the order they reached the socket, as the Mac would: a counter at or below the highest accepted one is refused. */
function openAll(wire: any[], chain: Uint8Array) {
  const receiver = createCrypto(prim).createReceiver({
    pair: PAIR,
    dir: 'p2m',
    chain,
  });
  return wire.map((w) => decodeMessage(receiver.open(decodeFrame(w))));
}

test('unackedOrderUnderBackpressure: a burst of sends stays within 64 frames, spends no counter beyond the bound, and arrives in counter order', async () => {
  const r = await rig({ delayMs: 2 });
  const total = 300;
  await Promise.all(Array.from({ length: total }, (_, i) => r.session.send({ id: `m${i}`, t: i, kind: 'event' })));
  assert.equal(r.wire.length, total);
  const ctrs = r.wire.map((w) => w.ctr);
  assert.deepEqual(
    ctrs,
    [...ctrs].sort((a, b) => a - b),
  );
  assert.equal(new Set(ctrs).size, total);
  assert.ok(r.peaks().peakFrames <= MAX_UNACKED_FRAMES, `peak ${r.peaks().peakFrames}`);
  assert.ok(r.peaks().peakAhead <= MAX_UNACKED_FRAMES, `counters ahead of acks ${r.peaks().peakAhead}`);
  // the callers' own order is the counter order, and the Mac's ratchet opens every frame once
  assert.deepEqual(
    openAll(r.wire, r.chain).map((m: any) => m.id),
    Array.from({ length: total }, (_, i) => `m${i}`),
  );
  r.session.close();
});

test('an upload of 20 MB over 8 streams on a slow socket: counters never decrease, every chunk arrives once, within 8 MB unacknowledged', async () => {
  const r = await rig({ delayMs: 3 });
  const chunk = 'A'.repeat(MAX_CHUNK);
  const perStream = Math.ceil((20 * 1024 * 1024) / 0.75 / MAX_CHUNK / 8);
  const sent = new Set<string>();
  await Promise.all(
    Array.from({ length: 8 }, async (_, s) => {
      // each stream queues all its chunks at once, the worst case for the bound
      await Promise.all(
        Array.from({ length: perStream }, (_, i) => {
          sent.add(`${s}:${i}`);
          return r.session.send({
            id: `${s}:${i}`,
            t: i,
            kind: 'event',
            data: chunk,
          } as any);
        }),
      );
    }),
  );
  assert.equal(r.wire.length, 8 * perStream);
  const ctrs = r.wire.map((w) => w.ctr);
  for (let i = 1; i < ctrs.length; i++) assert.ok(ctrs[i] > ctrs[i - 1], `counter ${ctrs[i]} after ${ctrs[i - 1]}`);
  const ids = openAll(r.wire, r.chain).map((m: any) => m.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(new Set(ids), sent);
  assert.ok(r.peaks().peakBytes <= MAX_UNACKED_BYTES, `peak bytes ${r.peaks().peakBytes}`);
  assert.ok(r.peaks().peakFrames <= MAX_UNACKED_FRAMES);
  r.session.close();
});

test('a refused or failed hand-off leaves a gap, never a lost later frame: the frames after it still open in order', async () => {
  const r = await rig({ refuse: (ctr) => ctr % 7 === 0 });
  const results = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => r.session.send({ id: `m${i}`, t: i, kind: 'event' })));
  const failed = results.filter((x) => x.status === 'rejected').length;
  assert.equal(failed, 5);
  assert.equal(r.wire.length, 40);
  assert.equal(openAll(r.wire, r.chain).length, 40, 'the Mac opens every frame, gaps or not');
  // the failure released its room: more sends go through
  await r.session.send({ id: 'after', t: 99, kind: 'event' });
  r.session.close();
});

test('a hand-off that throws or cannot start releases its room and rejects only its own caller', async () => {
  const chain = prim.randomBytes(32);
  let pair: any = {
    tx: { ctr: 0, chain: toHex(chain) },
    rx: { ctr: 0, chain: toHex(chain) },
  };
  const handed: number[] = [];
  const session = createPhoneSession({
    prim,
    pairId: PAIR,
    vault: ratchetsOver(
      () => pair,
      (p) => (pair = p),
    ),
    send: (frame: any) => {
      if (frame.ctr === 2) throw new Error('socket gone');
      handed.push(frame.ctr);
      return Promise.resolve();
    },
    onMessage: () => {},
  });
  const out = await Promise.allSettled([1, 2, 3].map((i) => session.send({ id: `m${i}`, t: i, kind: 'event' })));
  assert.deepEqual(
    out.map((x) => x.status),
    ['fulfilled', 'rejected', 'fulfilled'],
  );
  assert.deepEqual(handed, [1, 3]);
  session.close();
});

test('a message that cannot be sealed spends no counter and does not stop the sends behind it', async () => {
  const chain = prim.randomBytes(32);
  let pair: any = {
    tx: { ctr: 0, chain: toHex(chain) },
    rx: { ctr: 0, chain: toHex(chain) },
  };
  const session = createPhoneSession({
    prim,
    pairId: PAIR,
    vault: ratchetsOver(
      () => pair,
      (p) => (pair = p),
    ),
    send: async () => undefined,
    onMessage: () => {},
  });
  const bad = session.send({ nope: true } as any);
  const good = session.send({ id: 'ok', t: 1, kind: 'event' });
  await assert.rejects(bad);
  await good;
  assert.equal(pair.tx.ctr, 1);
  session.close();
});

test('a send waiting for room is refused when the session closes, and spends no counter', async () => {
  const chain = prim.randomBytes(32);
  let pair: any = {
    tx: { ctr: 0, chain: toHex(chain) },
    rx: { ctr: 0, chain: toHex(chain) },
  };
  // a socket that never answers: every frame stays unacknowledged
  const socket: any = { send() {}, close() {} };
  const relay = createPhoneRelay({ open: () => socket, onFrame: () => {}, onEvent: () => {}, onClose: () => {} });
  const connect = relay.connect('wss://relay.example/v1/ws', 't');
  socket.onmessage({ data: JSON.stringify({ t: 'hello', acks: true }) });
  await connect;
  const session = createPhoneSession({
    prim,
    pairId: PAIR,
    vault: ratchetsOver(
      () => pair,
      (p) => (pair = p),
    ),
    send: (frame: any) => relay.send(frame).then(() => undefined),
    room: relay.room,
    onMessage: () => {},
  });
  const all = Array.from({ length: MAX_UNACKED_FRAMES + 2 }, (_, i) => session.send({ id: `m${i}`, t: i, kind: 'event' }));
  const settled = Promise.allSettled(all);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(pair.tx.ctr, MAX_UNACKED_FRAMES, 'the 65th is not sealed while 64 wait for an acknowledgement');
  session.close();
  assert.equal(pair.tx.ctr, MAX_UNACKED_FRAMES);
  relay.close();
  const out = await settled;
  assert.equal(out.filter((x) => x.status === 'rejected' && /closed/.test(String((x as any).reason))).length, 2);
});

test('a request that waited past its deadline spends no counter, before or after the wait for room', async () => {
  const r = await rig();
  let expired = true;
  await assert.rejects(r.session.send({ id: 'late', t: 1, kind: 'event' }, { expired: () => expired }), /expired/);
  assert.equal(r.spent(), 0);
  // fine when the question is asked, expired by the time the room is there
  let asked = 0;
  await assert.rejects(r.session.send({ id: 'later', t: 2, kind: 'event' }, { expired: () => ++asked > 1 }), /expired/);
  assert.equal(r.spent(), 0);
  expired = false;
  await r.session.send({ id: 'ok', t: 3, kind: 'event' }, { expired: () => expired });
  assert.equal(r.spent(), 1);
  r.session.close();
});

test('a frame sealed as the session closes is refused and its room is freed', async () => {
  const gate = deferred();
  let pair: any = {
    tx: { ctr: 0, chain: toHex(prim.randomBytes(32)) },
    rx: { ctr: 0, chain: '' },
  };
  const session = createPhoneSession({
    prim,
    pairId: PAIR,
    vault: {
      sealTx: async (_id: string, fn: any) => {
        await gate.promise;
        return fn(pair.tx).value;
      },
    },
    send: async () => undefined,
    onMessage: () => {},
  });
  const pending = session.send({ id: 'a', t: 1, kind: 'event' });
  await new Promise((resolve) => setTimeout(resolve, 5));
  session.close();
  gate.resolve(undefined);
  await assert.rejects(pending, /closed/);
});

test('an oversize message is refused at once, spends no counter, and does not block the sends behind it', async () => {
  const r = await rig();
  const huge = r.session.send({ id: 'big', t: 1, kind: 'event', data: 'A'.repeat(MAX_UNACKED_BYTES + 10) } as any);
  const small = r.session.send({ id: 'small', t: 2, kind: 'event' });
  await assert.rejects(huge, /frame over 256 KB/);
  await small;
  assert.equal(r.spent(), 1);
  assert.equal(r.wire.length, 1);
  r.session.close();
});
