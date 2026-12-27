// A frame the phone cannot read ends the chosen computer's connection visibly (the line and Pair again), even before its computer has answered; a frame of another computer closes only that channel.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RemoteCryptoError } from '../shared/remote/crypto.mjs';
import { rig } from './support/phone/runtime-rig.ts';

const lost = () => new RemoteCryptoError('lost', 'this computer is too far ahead to catch up');

test('a frame that cannot be read, arriving while the chosen computer is still being connected, ends the connection with the line', async () => {
  rig.reset();
  rig.state.dial = 'hang';
  const runtime = await rig.ready();
  const connecting = runtime.connect('p_first').catch(() => undefined);
  await rig.settle();
  assert.equal(runtime.snapshot().selectedPair, 'p_first');
  rig.session('p_first').receive = async () => {
    throw lost();
  };
  rig.frame({ pair: 'p_first', ctr: 1 });
  await rig.settle(20);
  assert.equal(runtime.snapshot().phase, 'error');
  assert.match(runtime.snapshot().error!, /Can't read this computer's messages/);
  await connecting;
  runtime.disconnect();
});

test('a frame of another computer that cannot be read closes only that channel and the connection stays online', async () => {
  rig.reset();
  const runtime = await rig.online();
  rig.session('p_second').receive = async () => {
    throw lost();
  };
  rig.frame({ pair: 'p_second', ctr: 1 });
  await rig.settle(20);
  assert.equal(runtime.snapshot().phase, 'online');
  assert.equal(runtime.snapshot().error, null);
  assert.equal(rig.session('p_second').closed, true);
  assert.equal(rig.session('p_first').closed, false);
  runtime.disconnect();
});

test('a frame of the chosen computer that cannot be read ends the connection and lets the socket go', async () => {
  rig.reset();
  const runtime = await rig.online();
  rig.session('p_first').receive = async () => {
    throw lost();
  };
  rig.frame({ pair: 'p_first', ctr: 1 });
  await rig.settle(20);
  assert.equal(runtime.snapshot().phase, 'error');
  assert.match(runtime.snapshot().error!, /Can't read this computer's messages/);
  assert.equal(runtime.snapshot().selectedPair, null);
  assert.ok(rig.state.closes > 0, 'the socket is let go of');
  runtime.disconnect();
});
