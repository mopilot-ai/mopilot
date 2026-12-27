// What the phone relay client tells the link about its socket: the close code, a large message announced, the oldest frame held, and how long a frame took to be answered.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPhoneRelay } from '../shared/remote/phoneRelay.mjs';

const PAIR = 'p_12345678';
const frame = (ctr: number, box = '') => ({ pair: PAIR, dir: 'p2m', ctr, box });
const ack = (ctr: number) => ({ t: 'ack', pair: PAIR, dir: 'p2m', ctr });
const flush = () => new Promise((r) => setTimeout(r, 0));

interface Fake {
  sent: any[];
  onmessage?: any;
  onclose?: any;
  send(text: string): void;
  close(...a: any[]): void;
}

function rig(
  hooks: {
    onHeard?: (kind: unknown) => void;
    onIncoming?: (bytes: number) => void;
    onHeld?: (bytes: number | null) => void;
    onAcked?: (bytes: number, ms: number) => void;
    receipts?: boolean;
    onRefused?: (pair: string, code: string) => void;
  } = {},
) {
  const sockets: Fake[] = [];
  const closes: unknown[][] = [];
  const clock = { at: 1000 };
  const relay = createPhoneRelay({
    open: () => {
      const ws: Fake = {
        sent: [],
        send(text) {
          ws.sent.push(JSON.parse(text));
        },
        close() {},
      };
      sockets.push(ws);
      return ws;
    },
    onFrame: () => {},
    onEvent: () => {},
    onClose: (...a: unknown[]) => closes.push(a),
    now: () => clock.at,
    ...hooks,
  });
  const say = (ws: Fake, m: object) => ws.onmessage({ data: JSON.stringify(m) });
  const dial = async () => {
    const connect = relay.connect('wss://relay.example/v1/ws', 't');
    const ws = sockets.at(-1)!;
    say(ws, { t: 'hello', acks: true });
    await connect;
    return ws;
  };
  return { relay, sockets, closes, clock, say, dial };
}

test('a socket the relay closes reports its close code and any refusal that code means', async () => {
  const r = rig();
  const a = await r.dial();
  a.onclose({ code: 1012 });
  const b = await r.dial();
  b.onclose({ code: 4401 });
  const c = await r.dial();
  c.onclose({ code: 4503 });
  const d = await r.dial();
  d.onclose({});
  assert.deepEqual(r.closes, [
    [null, 1012],
    [null, 4401],
    ['capacity', 4503],
    [null, undefined],
  ]);
});

test('a large message the relay announces is told with its size; a size that cannot be one is not', async () => {
  const told: number[] = [];
  const r = rig({ onIncoming: (bytes) => told.push(bytes) });
  const a = await r.dial();
  r.say(a, { t: 'incoming', bytes: 400_000 });
  for (const bytes of [0, -5, 1.5, '9', null, undefined, Number.NaN]) r.say(a, { t: 'incoming', bytes });
  assert.deepEqual(told, [400_000]);
  const quiet = rig();
  quiet.say(await quiet.dial(), { t: 'incoming', bytes: 400_000 });
});

test('the size of the oldest frame the relay has not answered is told when it changes, and null when none is left', async () => {
  const held: Array<number | null> = [];
  const r = rig({ onHeld: (bytes) => held.push(bytes) });
  const a = await r.dial();
  const first = r.relay.send(frame(1, 'a'.repeat(100)));
  const second = r.relay.send(frame(2, 'b'.repeat(50)));
  const [one, two] = a.sent.filter((m) => m.t === 'frame').map((m) => JSON.stringify(m).length);
  assert.deepEqual(held, [one], 'a frame behind the oldest changes nothing');
  r.say(a, ack(1));
  await first;
  assert.deepEqual(held, [one, two]);
  r.say(a, ack(2));
  await second;
  assert.deepEqual(held, [one, two, null]);
});

test('a socket that drops keeps its frames held and says nothing; the identity close lets them go and says so', async () => {
  const held: Array<number | null> = [];
  const r = rig({ onHeld: (bytes) => held.push(bytes) });
  await r.dial();
  const sent = r.relay.send(frame(1, 'a'.repeat(10)));
  r.relay.drop(1000, 'network changed');
  assert.equal(held.length, 1);
  r.relay.close();
  await assert.rejects(sent, /disconnected/);
  assert.equal(held.length, 2);
  assert.equal(held[1], null);
});

test('a frame the relay refuses reports no time, one handed over before the socket opened is timed from its write', async () => {
  const acked: Array<[number, number]> = [];
  const r = rig({ onAcked: (bytes, ms) => acked.push([bytes, ms]) });
  const early = r.relay.send(frame(7));
  r.clock.at = 1500;
  const a = await r.dial();
  r.clock.at = 1800;
  r.say(a, ack(7));
  await early;
  assert.deepEqual(acked, [[JSON.stringify(a.sent.at(-1)).length, 300]]);
  const refused = r.relay.send(frame(8));
  r.say(a, { t: 'error', code: 'forbidden', pair: PAIR, ctr: 8 });
  await assert.rejects(refused, /forbidden/);
  assert.equal(acked.length, 1);
});

test('a frame answered reports its size and the time its bytes had: from its write, or from the answer before it when that came later', async () => {
  const acked: Array<[number, number]> = [];
  const r = rig({ onAcked: (bytes, ms) => acked.push([bytes, ms]) });
  const a = await r.dial();
  r.clock.at = 1000;
  const one = r.relay.send(frame(1, 'a'.repeat(100)));
  r.clock.at = 1100;
  const two = r.relay.send(frame(2, 'b'.repeat(100)));
  const size = JSON.stringify(a.sent.at(-1)).length;
  r.clock.at = 1600;
  r.say(a, ack(1));
  await one;
  r.clock.at = 1900;
  r.say(a, ack(2));
  await two;
  assert.deepEqual(acked, [
    [size, 600],
    [size, 300],
  ]);
  const quiet = rig();
  const b = await quiet.dial();
  const sent = quiet.relay.send(frame(1));
  quiet.say(b, ack(1));
  await sent;
});

test('a frame written again on the next socket is timed from its new write', async () => {
  const acked: Array<[number, number]> = [];
  const r = rig({ onAcked: (bytes, ms) => acked.push([bytes, ms]) });
  await r.dial();
  r.clock.at = 1000;
  const sent = r.relay.send(frame(1));
  r.relay.drop(1000, 'network changed');
  r.clock.at = 5000;
  const b = await r.dial();
  r.clock.at = 5300;
  r.say(b, ack(1));
  await sent;
  assert.equal(acked.length, 1);
  assert.equal(acked[0][1], 300);
});

test('a request the relay answers by id: sent with its id, answered ok, refused with its code; one that cannot be written fails alone', async () => {
  const r = rig();
  const a = await r.dial();
  const ping = r.relay.request({ t: 'ping' });
  assert.equal(a.sent.at(-1).t, 'ping');
  r.say(a, { t: 'ok', rid: a.sent.at(-1).rid });
  await ping;
  const refused = r.relay.request({ t: 'ping' });
  r.say(a, { t: 'error', code: 'forbidden', rid: a.sent.at(-1).rid });
  await assert.rejects(refused, /relay: forbidden/);
  await assert.rejects(r.relay.request({ t: 'ping', n: 1n }), /BigInt/);
  assert.equal(r.relay.connected(), true);
  await flush();
});

test('every message the relay sends on the open socket is heard with its kind, a frame, an event or an answer', async () => {
  const heard: unknown[] = [];
  const r = rig({ onHeard: (kind) => heard.push(kind) });
  const a = await r.dial();
  r.say(a, { t: 'frame', pair: PAIR, dir: 'm2p', ctr: 1 });
  r.say(a, { t: 'event', event: 'presence' });
  r.say(a, { t: 'ack', pair: PAIR, dir: 'p2m', ctr: 9 });
  r.say(a, {});
  assert.deepEqual(heard, ['hello', 'frame', 'event', 'ack', undefined]);
});

test('on a lane whose frames the relay never acknowledges a written frame is over: it takes no room and is not written again', async () => {
  const held: Array<number | null> = [];
  const r = rig({ receipts: false, onHeld: (bytes) => held.push(bytes) });
  const waiting = r.relay.send(frame(0));
  assert.equal(r.relay.unacked().frames, 1, 'handed over before the socket opened');
  const first = await r.dial();
  await waiting;
  for (let ctr = 1; ctr <= 100; ctr++) await r.relay.send(frame(ctr));
  assert.deepEqual(r.relay.unacked(), { frames: 0, bytes: 0 });
  await r.relay.room(8 * 1024 * 1024);
  assert.equal(held.at(-1), null);
  assert.equal(first.sent.length, 101);
  first.onclose({ code: 1006 });
  const second = await r.dial();
  assert.deepEqual(second.sent, [], 'the next socket starts empty');
});

test('a frame on such a lane that the relay could not pass on is told with its pair and why; a request’s refusal is its own', async () => {
  const refused: string[][] = [];
  const r = rig({ receipts: false, onRefused: (...a) => refused.push(a) });
  const ws = await r.dial();
  await r.relay.send(frame(1));
  r.say(ws, { t: 'error', code: 'peer_offline', pair: PAIR, ctr: 1 });
  r.say(ws, { t: 'error', code: 'unknown_pair', pair: PAIR });
  assert.deepEqual(refused, [
    [PAIR, 'peer_offline'],
    [PAIR, 'unknown_pair'],
  ]);
  const asked = r.relay.request({ t: 'host.revoke', host: 'h_1' });
  r.say(ws, { t: 'error', code: 'forbidden', pair: PAIR, rid: ws.sent.at(-1).rid });
  await assert.rejects(asked, /forbidden/);
  assert.equal(refused.length, 2);
  // a lane nobody listens on passes over it
  const quiet = rig({ receipts: false });
  const other = await quiet.dial();
  quiet.say(other, { t: 'error', code: 'peer_offline', pair: PAIR, ctr: 1 });
  assert.equal(quiet.closes.length, 0);
});
