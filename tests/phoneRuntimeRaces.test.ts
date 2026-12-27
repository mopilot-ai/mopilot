// Reversed completion tests for connection, pairing and sign-out ownership.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig } from './support/phone/runtime-rig.ts';

const S = rig.state;
const outcome = (promise: Promise<unknown>) =>
  promise.then(
    (value) => ({ value }),
    (error: Error) => ({ error: error.message }),
  );

test('retirement while the relay is still opening ends the connect and the pairing join, and the dial in progress goes with it', async () => {
  rig.reset();
  S.dial = 'hang';
  const runtime = await rig.ready();
  const connecting = outcome(runtime.connect('p_first'));
  await rig.settle();
  runtime.disconnect();
  assert.deepEqual(await connecting, { error: 'Connection cancelled' });
  assert.equal(S.pendingDial, null, 'the dial in progress was given up with the connection');
  S.usePairTransport = true;
  const pairing = outcome(runtime.pair('{}', 'Phone'));
  await rig.settle();
  runtime.disconnect();
  assert.deepEqual(await pairing, { error: 'Connection cancelled' });
  assert.deepEqual(S.joined, [], 'nothing was joined');
  runtime.disconnect();
});

test('overlapping sign-outs retire the older completion', async () => {
  rig.reset();
  let open!: (storage: object) => void;
  S.openStorage = () => new Promise((resolve) => (open = resolve));
  const runtime = rig.create();
  const start = runtime.start();
  await rig.settle();
  const first = runtime.signOut();
  const second = runtime.signOut();
  open({});
  await Promise.all([start, first, second]);
  assert.equal(runtime.snapshot().phase, 'signedOut');
});

test('a late failure of a send that belonged to an ended request cannot end a replacement request with the same id', async () => {
  rig.reset();
  const runtime = await rig.online();
  let late!: () => void;
  S.sendGate = new Promise<void>((resolve) => (late = resolve));
  const old = outcome(runtime.request('chat.list', {}));
  await rig.settle();
  runtime.disconnect();
  assert.deepEqual(await old, { error: 'Connection closed' });
  S.sendGate = null;
  await runtime.connect('p_first');
  const next = outcome(runtime.request('chat.list', {}));
  await rig.settle();
  S.failSend = true;
  late();
  await rig.settle();
  rig.answer('fresh');
  assert.deepEqual(await next, { value: 'fresh' });
  runtime.disconnect();
});

test('a second tap on another computer replaces the first, which ends as cancelled', async () => {
  rig.reset();
  rig.listing({ p_first: 'online', p_second: 'online' });
  const runtime = await rig.ready();
  const first = outcome(runtime.connect('p_first'));
  const second = outcome(runtime.connect('p_second'));
  assert.deepEqual(await first, { error: 'Connection cancelled' });
  assert.deepEqual(await second, { value: undefined });
  assert.equal(runtime.snapshot().selectedPair, 'p_second');
  assert.equal(S.sockets, 1);
  runtime.disconnect();
});

test('a computer paired on another relay is refused at once', async () => {
  rig.reset();
  S.pairs[0] = { ...S.pairs[0], relay: 'wss://elsewhere.example/v1/ws' };
  const runtime = await rig.ready();
  await assert.rejects(runtime.connect('p_first'), /Pair relay does not match/);
  assert.equal(runtime.snapshot().selectedPair, null);
  assert.equal(S.sockets, 0);
});

test('choosing a computer the open socket’s hello did not list opens a new socket once, and one it listed needs none', async () => {
  rig.reset();
  const runtime = await rig.online();
  rig.listing({ p_first: 'online', p_second: 'online' });
  await runtime.connect('p_second');
  assert.equal(S.sockets, 2, 'its hello knows the second computer');
  assert.deepEqual(S.drops, [{ code: 1000, reason: 'another computer' }]);
  assert.equal(runtime.snapshot().selectedPair, 'p_second');
  assert.equal(runtime.snapshot().phase, 'online');
  await runtime.connect('p_first');
  assert.equal(S.sockets, 2, 'both are on the open socket now');
  assert.equal(runtime.snapshot().selectedPair, 'p_first');
  runtime.disconnect();
});
