// The runtime's inbox drain and the channel of each computer: pairing replies that arrive as frames, frames that come while the counters are saved, unreadable replies, the catch-up walk, and a connect that ends before its channels are ready.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig } from './support/phone/runtime-rig.ts';

const S = rig.state;
const reply = { pair: 'p_12345678', dir: 'm2p', ctr: 0, nonce: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', box: 'AAAAAAAAAAAAAAAAAAAAAA==' };
const joinedNew = () => {
  S.pairs.push({ pairId: 'p_new', macId: 'mac3', relay: S.pairs[0].relay });
  rig.listing({ p_first: 'online', p_new: 'online' });
};

test('a pairing reply that arrives as a frame finishes the pairing and connects the new computer without a tap', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  joinedNew();
  rig.frame(reply);
  await time.advance(3000);
  assert.equal(runtime.snapshot().selectedPair, 'p_new');
  assert.equal(runtime.snapshot().phase, 'online');
  assert.equal(runtime.snapshot().safetyNumber, null);
  assert.ok(rig.session('p_new'), 'the new computer has its channel');
  runtime.disconnect();
});

test('a paired computer that cannot be chosen afterwards leaves the earlier one chosen and shows no error', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  rig.frame(reply);
  await time.advance(3000);
  assert.equal(runtime.snapshot().selectedPair, 'p_first');
  assert.equal(runtime.snapshot().error, null);
  assert.notEqual(runtime.snapshot().phase, 'error');
  runtime.disconnect();
});

test('a counter-zero frame that is not a sealed reply, or arrives with no pairing going on, is skipped', async () => {
  rig.reset();
  let finishes = 0;
  S.pairingOver = () => ({
    finish: async () => (finishes++, { pairId: 'p_new' }),
  });
  const runtime = await rig.online();
  rig.frame({ ...reply, nonce: 'AAAA' });
  await rig.settle(10);
  assert.equal(finishes, 0, 'too short to be a sealed reply');
  assert.equal(runtime.snapshot().phase, 'online');
  S.pairingOver = () => ({ status: () => 'idle', finish: async () => (finishes++, { pairId: 'p_new' }) });
  const idle = await rig.online();
  rig.frame(reply);
  await rig.settle(10);
  assert.equal(finishes, 0, 'no pairing is going on');
  assert.equal(idle.snapshot().phase, 'online');
  runtime.disconnect();
  idle.disconnect();
});

test('a frame that arrives while the counters are being saved is read in the same drain', async () => {
  rig.reset();
  const runtime = await rig.online();
  let release!: () => void;
  S.flushGate = new Promise<void>((resolve) => (release = resolve));
  rig.frame({ pair: 'p_first', ctr: 1 });
  await rig.settle(5);
  assert.equal(rig.session('p_first').flushes, 1, 'the save is waiting');
  rig.frame({ pair: 'p_first', ctr: 2 });
  release();
  await rig.settle(10);
  assert.deepEqual(
    rig.session('p_first').received.map((f: any) => f.ctr),
    [1, 2],
  );
  assert.equal(runtime.snapshot().phase, 'online');
  runtime.disconnect();
});

test('a reply the phone cannot read fails only the request it answers', async () => {
  rig.reset();
  const runtime = await rig.online();
  const asked = runtime.request('machine.hello', {}).then(
    () => 'answered',
    (error: Error) => error.message,
  );
  await rig.settle();
  const { options } = rig.session('p_first');
  options.onMalformed({ inReplyTo: null });
  options.onMalformed({ inReplyTo: 'not-asked' });
  await rig.settle();
  assert.equal(runtime.snapshot().phase, 'online');
  options.onMalformed({ inReplyTo: rig.sent().at(-1).id });
  assert.match(await asked, /could not read/);
  assert.equal(runtime.snapshot().phase, 'online');
  runtime.disconnect();
});

test('a channel hands its frames to the relay and the walk to a far-ahead computer is shown, then read again in place', async () => {
  rig.reset();
  const runtime = await rig.online();
  const { options } = rig.session('p_first');
  assert.equal(await options.send({ pair: 'p_first', ctr: 1 }, {}), undefined);
  const before = runtime.snapshot().relinks ?? 0;
  options.onCatchUp('start');
  assert.equal(runtime.snapshot().catchingUp, true);
  options.onCatchUp('done');
  assert.equal(runtime.snapshot().catchingUp, false);
  assert.equal(runtime.snapshot().relinks, before + 1);
  assert.equal(runtime.snapshot().phase, 'online');
  runtime.disconnect();
});

test('a connect ended before its channels were ready opens none and is cancelled', async () => {
  rig.reset();
  const runtime = await rig.ready();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const pairs = Object.assign([...S.pairs], { then: (resolve: (list: unknown) => void) => void gate.then(() => resolve([...S.pairs])) });
  S.pairs = pairs;
  const connecting = runtime.connect('p_first').then(
    () => 'connected',
    (error: Error) => error.constructor.name,
  );
  await rig.settle(5);
  runtime.disconnect();
  release();
  assert.equal(await connecting, 'ConnectionCancelled');
  assert.equal(runtime.snapshot().selectedPair, null);
});
