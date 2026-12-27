// A frame its sender no longer waits for does not leave the phone later, and a refusal that names no counter still ends the frame it is about.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPhoneRelay } from '../shared/remote/phoneRelay.mjs';

const PAIR = 'p_12345678';
const OTHER = 'p_87654321';
const frame = (ctr: number, pair = PAIR) => ({ pair, dir: 'p2m', ctr, box: 'x' });

function rig() {
  const sockets: any[] = [];
  const held: Array<number | null> = [];
  const heard: unknown[] = [];
  const relay = createPhoneRelay({
    open: () => {
      const ws: any = { sent: [] as any[], send: (text: string) => ws.sent.push(JSON.parse(text)), close: () => undefined };
      sockets.push(ws);
      return ws;
    },
    onFrame: () => undefined,
    onEvent: () => undefined,
    onClose: () => undefined,
    onHeld: (bytes) => held.push(bytes),
    onHeard: (kind) => heard.push(kind),
  });
  const say = (m: object) => sockets.at(-1).onmessage({ data: JSON.stringify(m) });
  const dial = async () => {
    const connected = relay.connect('wss://relay.example/v1/ws', 't');
    say({ t: 'hello', acks: true });
    await connected;
  };
  const drop = () => sockets.at(-1).onclose({ code: 1006 });
  const written = (at = -1) =>
    sockets
      .at(at)
      .sent.filter((m: any) => m.t === 'frame')
      .map((m: any) => m.ctr);
  return { relay, held, heard, say, dial, drop, written };
}
/** Watches a frame from the moment it is handed over: how it ended, or that it has not. */
const watch = (p: Promise<unknown>) => {
  let end = 'held';
  p.then(
    () => (end = 'taken'),
    (e) => (end = e.message),
  );
  return async () => {
    await new Promise((r) => setTimeout(r, 0));
    return end;
  };
};

test('what was given up while the relay was away is dropped at the next hello, whether it had been written or not, and the rest goes in order', async () => {
  const r = rig();
  await r.dial();
  let over = false;
  const wrote = watch(r.relay.send(frame(1), { expired: () => over }));
  const kept = watch(r.relay.send(frame(2), { expired: () => false }));
  r.drop();
  const never = watch(r.relay.send(frame(3), { expired: () => over }));
  const last = watch(r.relay.send(frame(4)));
  over = true;
  await r.dial();
  assert.deepEqual(r.written(), [2, 4]);
  assert.match(await wrote(), /expired before it was sent/);
  assert.match(await never(), /expired before it was sent/);
  assert.deepEqual([await kept(), await last()], ['held', 'held']);
  assert.equal(r.relay.unacked().frames, 2);
  r.say({ t: 'ack', pair: PAIR, dir: 'p2m', ctr: 2, via: 'mailbox' });
  r.say({ t: 'ack', pair: PAIR, dir: 'p2m', ctr: 4, via: 'mailbox' });
  assert.deepEqual([await kept(), await last()], ['taken', 'taken']);
  assert.equal(r.held.at(-1), null, 'nothing is held any more');
});

test('a frame given up while it waited behind others is dropped at its turn', async () => {
  const r = rig();
  await r.dial();
  let over = false;
  const sent = [1, 2, 3, 4, 5, 6].map((ctr) => watch(r.relay.send(frame(ctr), { expired: () => over && ctr === 5 })));
  r.drop();
  await r.dial();
  assert.deepEqual(r.written(), [1, 2, 3, 4], 'the first four go again, the others wait for answers');
  over = true;
  r.say({ t: 'ack', pair: PAIR, dir: 'p2m', ctr: 1, via: 'mailbox' });
  assert.deepEqual(r.written(), [1, 2, 3, 4, 6]);
  assert.match(await sent[4]!(), /expired before it was sent/);
});

test('a refusal without a counter ends the oldest frame of that computer that was written and not answered, one for one', async () => {
  const r = rig();
  await r.dial();
  const other = watch(r.relay.send(frame(7, OTHER)));
  const first = watch(r.relay.send(frame(1)));
  const second = watch(r.relay.send(frame(2)));
  r.say({ t: 'error', code: 'unknown_pair', pair: PAIR });
  assert.deepEqual([await first(), await second(), await other()], ['relay: unknown_pair', 'held', 'held']);
  r.say({ t: 'error', code: 'unknown_pair', pair: PAIR });
  assert.deepEqual([await second(), await other()], ['relay: unknown_pair', 'held']);
  r.say({ t: 'error', code: 'unknown_pair', pair: PAIR });
  assert.equal(await other(), 'held', 'a refusal of nothing the phone holds ends nothing');
  assert.equal(r.relay.unacked().frames, 1);
});

test('a frame that waits for its turn on a new socket is not the one a refusal without a counter means', async () => {
  const r = rig();
  await r.dial();
  const sent = [1, 2, 3, 4, 5].map((ctr) => watch(r.relay.send(frame(ctr))));
  r.drop();
  await r.dial();
  assert.deepEqual(r.written(), [1, 2, 3, 4]);
  for (const ctr of [1, 2, 3]) r.say({ t: 'ack', pair: PAIR, dir: 'p2m', ctr, via: 'mailbox' });
  r.say({ t: 'error', code: 'bad_dir', pair: PAIR });
  assert.equal(await sent[3]!(), 'relay: bad_dir');
  assert.equal(await sent[4]!(), 'held');
});

test('the owner hears of every message with its kind', async () => {
  const r = rig();
  await r.dial();
  r.say({ t: 'event', ev: 'machine.presence', pair: PAIR });
  r.say({ t: 'ack', pair: PAIR, dir: 'p2m', ctr: 9 });
  assert.deepEqual(r.heard, ['hello', 'event', 'ack']);
});
