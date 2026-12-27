// The phone relay client keeps a frame it handed over until the relay answers: a dropped or closed socket rejects nothing, the next hello (with acks) writes the unanswered frames again in counter order inside a window, and only close() ends them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPhoneRelay } from '../shared/remote/phoneRelay.mjs';

const PAIR = 'p_12345678';
const frame = (ctr: number, pad = 0) => ({ pair: PAIR, dir: 'p2m', ctr, box: 'x'.repeat(pad) });
const flush = () => new Promise((r) => setTimeout(r, 0));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ackOf = (ctr: number, via = 'mailbox') => ({ t: 'ack', pair: PAIR, dir: 'p2m', ctr, via });

type Fake = {
  sent: any[];
  closed: any[];
  onmessage?: any;
  onclose?: any;
  onerror?: any;
  send: (t: string) => void;
  close: (...a: any[]) => void;
  failSend?: boolean;
};

function rig(o: { timeoutMs?: number } = {}) {
  const sockets: Fake[] = [];
  const frames: any[] = [];
  const closes: any[] = [];
  const relay = createPhoneRelay({
    timeoutMs: o.timeoutMs,
    open: () => {
      const ws: Fake = {
        sent: [],
        closed: [],
        send(text: string) {
          if (ws.failSend) throw new Error('INVALID_STATE_ERR');
          ws.sent.push(JSON.parse(text));
        },
        close(...a: any[]) {
          ws.closed.push(a);
        },
      };
      sockets.push(ws);
      return ws;
    },
    onFrame: (f: any) => frames.push(f),
    onEvent: () => {},
    onClose: (r?: any) => closes.push(r ?? null),
  });
  const say = (ws: Fake, m: object) => ws.onmessage({ data: JSON.stringify(m) });
  /** Opens a socket and delivers the relay's hello. */
  const dial = async (acks = true) => {
    const connect = relay.connect('wss://relay.example/v1/ws', 't');
    const ws = sockets.at(-1)!;
    say(ws, acks ? { t: 'hello', acks: true } : { t: 'hello' });
    await connect;
    return ws;
  };
  const ctrs = (ws: Fake) => ws.sent.filter((m) => m.t === 'frame').map((m) => m.ctr);
  return { relay, sockets, frames, closes, say, dial, ctrs };
}

/** Settles with the state of a promise without waiting for it. */
const stateOf = async (p: Promise<unknown>) => {
  let s = 'pending';
  p.then(
    () => (s = 'resolved'),
    (e) => (s = `rejected: ${e.message}`),
  );
  await flush();
  return s;
};

test('a drop rejects nothing: the frame is written again on the next socket and resolves on its ack', async () => {
  const r = rig();
  const a = await r.dial();
  const sent = r.relay.send(frame(1));
  assert.deepEqual(r.ctrs(a), [1]);
  r.relay.drop(4000, 'quiet');
  assert.deepEqual(a.closed, [[4000, 'quiet']]);
  assert.equal(r.closes.length, 0, 'a drop we made is not a close the relay made');
  assert.equal(await stateOf(sent), 'pending');
  const b = await r.dial();
  assert.deepEqual(
    b.sent.filter((m) => m.t === 'frame'),
    [{ t: 'frame', ...frame(1) }],
    'verbatim',
  );
  r.say(b, ackOf(1));
  await sent;
  assert.deepEqual(r.relay.unacked(), { frames: 0, bytes: 0 });
});

test('a socket the relay closed rejects nothing either, and the owner is told', async () => {
  const r = rig();
  const a = await r.dial();
  const sent = r.relay.send(frame(1));
  a.onclose({ code: 1012 });
  assert.equal(r.closes.length, 1);
  assert.equal(await stateOf(sent), 'pending');
  assert.equal(r.relay.connected(), false);
  const b = await r.dial();
  assert.deepEqual(r.ctrs(b), [1]);
  r.say(b, ackOf(1, 'consumed'));
  await sent;
});

test('close() is the identity close: it rejects every frame, written or queued, and frees the room', async () => {
  const r = rig();
  const a = await r.dial();
  const written = r.relay.send(frame(1));
  r.relay.drop(1000, 'x');
  const queued = r.relay.send(frame(2));
  const waiting = r.relay.room(10, undefined);
  assert.ok(a);
  r.relay.close();
  await assert.rejects(written, /relay disconnected/);
  await assert.rejects(queued, /relay disconnected/);
  await waiting;
  assert.deepEqual(r.relay.unacked(), { frames: 0, bytes: 0 });
});

test('a frame handed over while there is no socket, or while one is still connecting, waits instead of failing', async () => {
  const r = rig();
  const early = r.relay.send(frame(1));
  assert.equal(await stateOf(early), 'pending');
  const connect = r.relay.connect('wss://relay.example/v1/ws', 't');
  const ws = r.sockets.at(-1)!;
  const during = r.relay.send(frame(2));
  assert.deepEqual(r.ctrs(ws), [], 'nothing is written to a socket that is not open');
  r.say(ws, { t: 'hello', acks: true });
  await connect;
  assert.deepEqual(r.ctrs(ws), [1, 2], 'in counter order');
  r.say(ws, ackOf(1));
  r.say(ws, ackOf(2));
  await Promise.all([early, during]);
});

test('a request the relay refuses by id fails with its code, or a plain error for a code the phone does not know', async () => {
  const r = rig();
  const a = await r.dial();
  const known = r.relay.join(PAIR);
  r.say(a, { t: 'error', code: 'taken', rid: a.sent[0].rid });
  await assert.rejects(known, /relay: taken/);
  const unknown = r.relay.join(PAIR);
  r.say(a, { t: 'error', code: 'something_new', rid: a.sent[1].rid });
  await assert.rejects(unknown, /relay: error/);
});

test('requests the relay answers by id still fail at once with no socket, and on a drop (their answer can never come)', async () => {
  const r = rig();
  await assert.rejects(r.relay.join(PAIR), /disconnected/);
  await r.dial();
  const join = r.relay.join(PAIR);
  r.relay.drop(1000, 'x');
  await assert.rejects(join, /disconnected/);
});

test('the resend is windowed: the oldest 4 frames, then one more for each answer, with fresh frames behind them', async () => {
  const r = rig();
  const a = await r.dial();
  const sends = Array.from({ length: 10 }, (_, i) => r.relay.send(frame(i + 1)));
  assert.deepEqual(r.ctrs(a), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  r.relay.drop(1000, 'x');
  const connect = r.relay.connect('wss://relay.example/v1/ws', 't');
  const b = r.sockets.at(-1)!;
  const fresh = r.relay.send(frame(11));
  r.say(b, { t: 'hello', acks: true });
  await connect;
  assert.deepEqual(r.ctrs(b), [1, 2, 3, 4]);
  r.say(b, ackOf(2));
  assert.deepEqual(r.ctrs(b), [1, 2, 3, 4, 5]);
  r.say(b, ackOf(1, 'consumed'));
  r.say(b, ackOf(3));
  assert.deepEqual(r.ctrs(b), [1, 2, 3, 4, 5, 6, 7]);
  for (const c of [4, 5, 6, 7]) r.say(b, ackOf(c));
  assert.deepEqual(r.ctrs(b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 'the fresh frame follows the last old one');
  for (const c of [8, 9, 10, 11]) r.say(b, ackOf(c));
  await Promise.all([...sends, fresh]);
  // a fresh frame after the backlog is written at once, no window
  const later = [12, 13, 14, 15, 16, 17].map((c) => r.relay.send(frame(c)));
  assert.deepEqual(r.ctrs(b).slice(-6), [12, 13, 14, 15, 16, 17]);
  for (const c of [12, 13, 14, 15, 16, 17]) r.say(b, ackOf(c));
  await Promise.all(later);
});

test('the resend window is also 1 MB: one large frame is written and the next waits for its answer', async () => {
  const r = rig();
  const a = await r.dial();
  const sends = [1, 2, 3].map((c) => r.relay.send(frame(c, 600_000)));
  assert.equal(r.ctrs(a).length, 3);
  r.relay.drop(1000, 'x');
  const b = await r.dial();
  assert.deepEqual(r.ctrs(b), [1], '600 KB in flight, the next 600 KB would pass 1 MB');
  r.say(b, ackOf(1));
  assert.deepEqual(r.ctrs(b), [1, 2]);
  r.say(b, ackOf(2));
  r.say(b, ackOf(3));
  await Promise.all(sends);
});

test('noAcksDropAndDial: a relay whose hello has no acks gets nothing written again; the frames it had are lost as today', async () => {
  const r = rig();
  const a = await r.dial(false);
  const lost = r.relay.send(frame(1));
  assert.deepEqual(r.ctrs(a), [1]);
  r.relay.drop(1000, 'x');
  const queued = r.relay.send(frame(2));
  const b = await r.dial(false);
  await assert.rejects(lost, /relay disconnected/);
  assert.deepEqual(r.ctrs(b), [2], 'a frame that never left is written, one that did is not written again');
  r.say(b, ackOf(2));
  await queued;
  assert.deepEqual(r.relay.unacked(), { frames: 0, bytes: 0 });
});

test('room() is the bound of 64 frames and 8 MB: it waits, and an answer or a refusal frees it', async () => {
  const r = rig();
  const a = await r.dial();
  const sends = Array.from({ length: 64 }, (_, i) => r.relay.send(frame(i + 1)));
  let got = false;
  const room = r.relay.room(10).then(() => (got = true));
  await flush();
  assert.equal(got, false);
  r.say(a, ackOf(1));
  await room;
  assert.equal(r.relay.unacked().frames, 63);
  // bytes: one frame of 5 MB, then another of 4 MB does not fit
  const big = r.relay.send(frame(65, 5 * 1024 * 1024));
  let fit = false;
  const next = r.relay.room(4 * 1024 * 1024).then(() => (fit = true));
  await flush();
  r.say(a, ackOf(2));
  await flush();
  assert.equal(fit, false, 'frames count is under 64 but the bytes are not');
  r.say(a, { t: 'error', code: 'mailbox_full', pair: PAIR, ctr: 65 });
  await assert.rejects(big, /relay: mailbox_full/);
  await next;
  assert.equal(fit, true);
  for (let c = 3; c <= 64; c++) r.say(a, ackOf(c));
  await Promise.all(sends.slice(1));
});

test('room() admits a message over the byte bound when nothing is waiting (it can never fit otherwise) and can be aborted', async () => {
  const r = rig();
  await r.dial();
  await r.relay.room(9 * 1024 * 1024);
  r.relay.send(frame(1)).catch(() => undefined);
  const abort = new AbortController();
  const waiting = r.relay.room(9 * 1024 * 1024, abort.signal);
  abort.abort();
  await assert.rejects(waiting, /aborted/);
  await assert.rejects(r.relay.room(9 * 1024 * 1024, AbortSignal.abort()), /aborted/);
  await assert.rejects(r.relay.room(1, AbortSignal.abort()), /aborted/);
  r.relay.close();
});

test('a socket opened twice: the first connect fails, its late messages are ignored, and the frames are written on the second', async () => {
  const r = rig();
  const a = await r.dial();
  const sent = r.relay.send(frame(1));
  const first = r.relay.connect('wss://relay.example/v1/ws', 't');
  const second = r.relay.connect('wss://relay.example/v1/ws', 't');
  await assert.rejects(first, /disconnected/);
  const [, b, c] = r.sockets;
  assert.ok(a && b && c);
  assert.equal(b.closed.length, 1);
  r.say(b, { t: 'hello', acks: true });
  r.say(b, ackOf(1));
  assert.equal(await stateOf(sent), 'pending', 'an answer from the socket that was replaced is not trusted');
  r.say(c, { t: 'hello', acks: true });
  await second;
  assert.deepEqual(r.ctrs(c), [1]);
  r.say(c, ackOf(1));
  await sent;
});

test('an ack that arrives on the old socket after the drop is ignored; the answer to the resend settles the frame', async () => {
  const r = rig();
  const a = await r.dial();
  const sent = r.relay.send(frame(1));
  r.relay.drop(1000, 'x');
  r.say(a, ackOf(1));
  assert.equal(await stateOf(sent), 'pending');
  const b = await r.dial();
  assert.deepEqual(r.ctrs(b), [1]);
  r.say(b, ackOf(1, 'mailbox'));
  await sent;
});

test('a hello that never comes: the connect fails, the socket is closed, and the frames stay for the next dial', async () => {
  const r = rig({ timeoutMs: 20 });
  const a = await r.dial();
  const sent = r.relay.send(frame(1));
  r.relay.drop(1000, 'x');
  await assert.rejects(r.relay.connect('wss://relay.example/v1/ws', 't'), /timed out/);
  assert.equal(r.sockets.at(-1)!.closed.length, 1);
  assert.equal(await stateOf(sent), 'pending');
  const b = await r.dial();
  assert.ok(a);
  assert.deepEqual(r.ctrs(b), [1]);
  r.say(b, ackOf(1));
  await sent;
});

test('a socket that fails or closes before its hello fails the connect and keeps the frames', async () => {
  const r = rig();
  const sent = r.relay.send(frame(1));
  const errored = r.relay.connect('wss://relay.example/v1/ws', 't');
  r.sockets.at(-1)!.onerror();
  await assert.rejects(errored, /failed/);
  const closed = r.relay.connect('wss://relay.example/v1/ws', 't');
  r.sockets.at(-1)!.onclose({ code: 1006 });
  await assert.rejects(closed, /closed/);
  assert.equal(await stateOf(sent), 'pending');
  const b = await r.dial();
  assert.deepEqual(r.ctrs(b), [1]);
  r.say(b, ackOf(1));
  await sent;
});

test('an ack for a counter nobody waits for, and a second answer for one already settled, change nothing', async () => {
  const r = rig();
  const a = await r.dial();
  const one = r.relay.send(frame(1));
  const two = r.relay.send(frame(2));
  r.say(a, ackOf(99));
  r.say(a, { t: 'ack', pair: 'other', dir: 'p2m', ctr: 1 });
  r.say(a, ackOf(1));
  r.say(a, ackOf(1));
  r.say(a, { t: 'error', code: 'mailbox_full', pair: PAIR, ctr: 1 });
  await one;
  assert.equal(await stateOf(two), 'pending');
  assert.equal(r.relay.unacked().frames, 1);
  r.say(a, { t: 'hello', acks: true });
  assert.deepEqual(r.ctrs(a), [1, 2], 'a second hello writes nothing');
  r.say(a, ackOf(2));
  await two;
});

test('a refused frame fails only itself, with the relay code, and an unknown code is a plain error', async () => {
  const r = rig();
  const a = await r.dial();
  const one = r.relay.send(frame(1));
  const two = r.relay.send(frame(2));
  const three = r.relay.send(frame(3));
  r.say(a, { t: 'error', code: 'ctr_conflict', pair: PAIR, ctr: 1 });
  r.say(a, { t: 'error', code: 'mailbox_full', pair: PAIR, ctr: 2 });
  r.say(a, ackOf(3));
  await assert.rejects(one, /relay: error/);
  await assert.rejects(two, /relay: mailbox_full/);
  await three;
  assert.equal(r.relay.unacked().frames, 0);
});

test('a refusal during the resend fails that frame and the window moves on', async () => {
  const r = rig();
  const a = await r.dial();
  const sends = Array.from({ length: 6 }, (_, i) => r.relay.send(frame(i + 1)));
  r.relay.drop(1000, 'x');
  const b = await r.dial();
  assert.deepEqual(r.ctrs(b), [1, 2, 3, 4]);
  r.say(b, { t: 'error', code: 'expired', pair: PAIR, ctr: 1 });
  assert.deepEqual(r.ctrs(b), [1, 2, 3, 4, 5]);
  for (const c of [2, 3, 4, 5, 6]) r.say(b, ackOf(c));
  const out = await Promise.allSettled(sends);
  assert.deepEqual(
    out.map((x) => x.status),
    ['rejected', ...Array(5).fill('fulfilled')],
  );
  assert.ok(a);
});

test('the same counter handed over again replaces the earlier frame, which fails; the new one is written and answered on its own', async () => {
  const r = rig();
  const a = await r.dial();
  const first = r.relay.send(frame(1));
  const again = r.relay.send(frame(1, 3));
  await assert.rejects(first, /replaced/);
  assert.deepEqual(r.ctrs(a), [1, 1]);
  assert.equal(r.relay.unacked().frames, 1);
  r.say(a, ackOf(1));
  await again;
});

test('frames are written in the order they were handed over, also across pairs', async () => {
  const r = rig();
  const other = { pair: 'p_87654321', dir: 'p2m', ctr: 1, box: '' };
  const sends = [r.relay.send(frame(3)), r.relay.send(other), r.relay.send(frame(4))];
  const a = await r.dial();
  assert.deepEqual(
    a.sent.map((m) => `${m.pair}:${m.ctr}`),
    [`${PAIR}:3`, 'p_87654321:1', `${PAIR}:4`],
  );
  r.say(a, ackOf(3));
  r.say(a, { t: 'ack', pair: 'p_87654321', dir: 'p2m', ctr: 1 });
  r.say(a, ackOf(4));
  await Promise.all(sends);
});

test('a frame that cannot be written as text is the caller’s error and does not touch the connection', async () => {
  const r = rig();
  await r.dial();
  await assert.rejects(r.relay.send({ pair: PAIR, dir: 'p2m', ctr: 1, box: 1n as any }), /BigInt/);
  assert.equal(r.relay.connected(), true);
  assert.equal(r.relay.unacked().frames, 0);
});

test('a socket that throws on write is a lost connection: the owner is told and the frame stays for the next socket', async () => {
  const r = rig();
  const a = await r.dial();
  a.failSend = true;
  const sent = r.relay.send(frame(1));
  assert.equal(r.closes.length, 1);
  assert.equal(r.relay.connected(), false);
  assert.equal(a.closed.length, 1);
  assert.equal(await stateOf(sent), 'pending');
  const b = await r.dial();
  assert.deepEqual(r.ctrs(b), [1]);
  r.say(b, ackOf(1));
  await sent;
});

test('a message that is not text or is too large drops the socket, keeps the frames and tells the owner', async () => {
  const r = rig();
  const a = await r.dial();
  const sent = r.relay.send(frame(1));
  a.onmessage({ data: new Uint8Array(2) });
  assert.equal(r.closes.length, 1);
  assert.equal(await stateOf(sent), 'pending');
  const b = await r.dial();
  assert.deepEqual(r.ctrs(b), [1]);
  b.onmessage({ data: 'x'.repeat(400001) });
  assert.equal(r.closes.length, 2);
  b.onmessage({ data: 'not json' });
  r.relay.close();
  await assert.rejects(sent, /disconnected/);
});

test('receipts follow the socket: not sent while there is none, sent on the next socket after its hello', async () => {
  const r = rig();
  const a = await r.dial();
  r.say(a, { t: 'frame', pair: PAIR, dir: 'm2p', ctr: 4 });
  assert.equal(r.frames.length, 1);
  assert.equal(r.relay.acker.settle(r.frames[0], 'accepted'), true);
  r.relay.drop(1000, 'x');
  assert.equal(r.relay.acker.settle(r.frames[0], 'accepted'), false, 'no socket, no receipt: the relay sends the frame again');
  const b = await r.dial();
  r.say(b, { t: 'frame', pair: PAIR, dir: 'm2p', ctr: 4 });
  assert.equal(r.frames.length, 2);
  assert.equal(r.relay.acker.settle(r.frames[1], 'duplicate'), true);
  assert.deepEqual(b.sent.at(-1), { t: 'ack', pair: PAIR, dir: 'm2p', ctr: 4 });
  await sleep(0);
});

test('after close() a send fails at once and no stale frame reaches the next identity; connect() opens the relay again', async () => {
  const r = rig();
  await r.dial();
  r.relay.close();
  assert.equal(await stateOf(r.relay.send(frame(2))), 'rejected: relay disconnected');
  assert.deepEqual(r.relay.unacked(), { frames: 0, bytes: 0 });
  const b = await r.dial();
  assert.deepEqual(r.ctrs(b), []);
  const next = r.relay.send(frame(1));
  assert.deepEqual(r.ctrs(b), [1]);
  r.say(b, ackOf(1));
  await next;
});
