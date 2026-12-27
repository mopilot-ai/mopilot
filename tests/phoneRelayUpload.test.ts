// A 20 MB upload over 8 streams survives two socket cuts: the relay client writes the unanswered frames again, windowed and in counter order, so every frame arrives once, in order, and no more than the window is uploaded twice.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPhoneRelay } from '../shared/remote/phoneRelay.mjs';
import { createPhoneSession } from '../shared/remote/phoneSession.mjs';
import { createCrypto } from '../shared/remote/crypto.mjs';
import { decodeFrame, decodeMessage, toHex } from '../shared/remote/envelope.mjs';
import { MAX_CHUNK } from '../shared/remote/schema.mjs';
import { ratchetsOver } from './support/ratchetsOver.ts';
import { prim } from './support/phonePairingFixture.ts';

const PAIR = 'p_12345678';
const WINDOW_FRAMES = 4;

/** The relay as the phone sees it: it stores a frame the first time it arrives (an old counter is a duplicate, acked), and a cut loses what had not arrived yet. */
function rig() {
  const chain = prim.randomBytes(32);
  let pair: any = { tx: { ctr: 0, chain: toHex(chain) }, rx: { ctr: 0, chain: toHex(chain) } };
  const stored = new Map<number, any>();
  const arrival: number[] = [];
  const perSocket: number[][] = [];
  let writes = 0,
    sockets: any[] = [];
  const relay = createPhoneRelay({
    open: () => {
      const log: number[] = [];
      perSocket.push(log);
      const ws: any = {
        alive: true,
        send(text: string) {
          if (!ws.alive) throw new Error('INVALID_STATE_ERR');
          const m = JSON.parse(text);
          writes++;
          log.push(m.ctr);
          const key = { pair: m.pair, dir: m.dir, ctr: m.ctr };
          setTimeout(() => {
            if (!ws.alive) return; // cut on the way: never arrived
            const fresh = !stored.has(m.ctr);
            if (fresh) stored.set(m.ctr, m), arrival.push(m.ctr);
            ws.onmessage({ data: JSON.stringify({ t: 'ack', ...key, via: fresh ? 'mailbox' : 'consumed' }) });
          }, 1);
        },
        close() {
          ws.alive = false;
        },
      };
      sockets.push(ws);
      return ws;
    },
    onFrame: () => {},
    onEvent: () => {},
    onClose: () => {},
  });
  const dial = async () => {
    const connect = relay.connect('wss://relay.example/v1/ws', 't');
    sockets.at(-1).onmessage({ data: JSON.stringify({ t: 'hello', acks: true }) });
    await connect;
  };
  /** The network cuts the socket: nothing more arrives, the phone is told it closed. */
  const cut = () => {
    const ws = sockets.at(-1);
    ws.alive = false;
    ws.onclose({ code: 1006 });
  };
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
  return { relay, session, dial, cut, stored, arrival, perSocket, writes: () => writes, chain };
}

test('uploadSurvivesDrop: 20 MB over 8 streams, the socket cut twice (the second time during the resend): every frame arrives once, in order, with at most the window uploaded twice', async () => {
  const r = rig();
  await r.dial();
  const chunk = 'A'.repeat(MAX_CHUNK);
  const perStream = Math.ceil((20 * 1024 * 1024) / 0.75 / MAX_CHUNK / 8);
  const total = 8 * perStream;
  const sent = new Set<string>();
  let inflightAtCut = 0;
  let cuts = 0;
  const uploads = Promise.all(
    Array.from({ length: 8 }, (_, s) =>
      Promise.all(
        Array.from({ length: perStream }, (_, i) => {
          sent.add(`${s}:${i}`);
          return r.session.send({ id: `${s}:${i}`, t: i, kind: 'event', data: chunk } as any);
        }),
      ),
    ),
  );
  // the cuts: once a third of the frames arrived, and again at once after the redial, before any resent frame is answered
  const watcher = (async () => {
    while (r.arrival.length < total / 3) await new Promise((x) => setTimeout(x, 1));
    inflightAtCut = r.relay.unacked().frames;
    r.cut();
    cuts++;
    await r.dial();
    r.cut();
    cuts++;
    await r.dial();
  })();
  await watcher;
  await uploads;
  assert.equal(cuts, 2);
  assert.equal(r.stored.size, total, 'every frame arrived');
  assert.equal(r.arrival.length, total, 'and once');
  for (let i = 1; i < r.arrival.length; i++) assert.ok(r.arrival[i] > r.arrival[i - 1], 'in counter order, as the Mac needs');
  for (const log of r.perSocket)
    for (let i = 1; i < log.length; i++)
      assert.ok(log[i] > log[i - 1], `counters never decrease on a socket: ${log[i]} after ${log[i - 1]}`);
  const extra = r.writes() - total;
  assert.ok(extra <= inflightAtCut + WINDOW_FRAMES, `${extra} frames written twice, ${inflightAtCut} were unanswered at the first cut`);
  assert.ok(extra <= 64 + WINDOW_FRAMES);
  // the Mac side: one ratchet opens every frame in arrival order
  const receiver = createCrypto(prim).createReceiver({ pair: PAIR, dir: 'p2m', chain: r.chain });
  const ids = r.arrival.map((ctr) => (decodeMessage(receiver.open(decodeFrame(r.stored.get(ctr)))) as any).id);
  assert.deepEqual(new Set(ids), sent);
  assert.deepEqual(r.relay.unacked(), { frames: 0, bytes: 0 });
  r.session.close();
});

test('a cut while frames wait for room fails none of them: the sends finish after the redial', async () => {
  const r = rig();
  await r.dial();
  const sends = Array.from({ length: 150 }, (_, i) => r.session.send({ id: `m${i}`, t: i, kind: 'event' }));
  await new Promise((x) => setTimeout(x, 2));
  r.cut();
  await new Promise((x) => setTimeout(x, 5));
  await r.dial();
  await Promise.all(sends);
  assert.equal(r.stored.size, 150);
  r.session.close();
});
