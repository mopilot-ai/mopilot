// Removing a computer while the phone waits for another one: the chosen computer, its socket and its wait carry on.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig } from './support/phone/runtime-rig.ts';

const S = rig.state;
const idle = () => {
  S.pairingOver = () => ({ status: () => 'idle' });
};
const ids = (runtime: any) => runtime.snapshot().pairs.map((p: any) => p.pairId);

/** A phone that tapped p_first while its computer was away, and has been told so: it waits for p_first on an open socket. */
async function waitingFor(t: any) {
  rig.reset();
  idle();
  rig.listing({ p_first: 'gone', p_second: 'online' });
  const time = rig.timers(t);
  const runtime = await rig.ready();
  await assert.rejects(runtime.connect('p_first'), /offline/);
  await time.advance(3100);
  assert.equal(runtime.snapshot().phase, 'offline');
  assert.equal(runtime.snapshot().selectedPair, 'p_first');
  return { runtime, time };
}

test('removing another computer goes over the open socket and the wait for this one goes on', async (t) => {
  const { runtime, time } = await waitingFor(t);
  const sockets = S.sockets;
  const generation = runtime.snapshot().generation;
  await runtime.unpair('p_second');
  assert.deepEqual(S.removed, ['p_second']);
  assert.deepEqual(ids(runtime), ['p_first']);
  assert.equal(S.sockets, sockets);
  assert.equal(runtime.snapshot().selectedPair, 'p_first');
  assert.equal(runtime.snapshot().phase, 'offline');
  assert.equal(runtime.snapshot().generation, generation);
  rig.presence('p_first', 'online');
  await time.advance(100);
  assert.equal(runtime.snapshot().phase, 'online');
  assert.equal(runtime.snapshot().selectedPair, 'p_first');
  runtime.disconnect();
});

test('a computer that removed this phone as the other one was removed ends the wait, with no new socket', async (t) => {
  const { runtime, time } = await waitingFor(t);
  const sockets = S.sockets;
  S.relayOver.remove = async () => {
    rig.event({ ev: 'pair.removed', pair: 'p_first' });
    return {};
  };
  await runtime.unpair('p_second');
  await time.advance(200);
  assert.deepEqual(runtime.snapshot().pairs, []);
  assert.equal(runtime.snapshot().selectedPair, null);
  // nothing is left to reconnect: Home offers pairing, and the line says why
  assert.equal(runtime.snapshot().phase, 'ready');
  assert.match(runtime.snapshot().error!, /no longer paired/);
  assert.equal(S.sockets, sockets);
  await time.advance(5000);
  assert.equal(S.sockets, sockets);
  runtime.disconnect();
});

test('a tap on the waited-for computer during the removal keeps it chosen and opens no second socket', async (t) => {
  const { runtime } = await waitingFor(t);
  const sockets = S.sockets;
  const removal = runtime.unpair('p_second');
  const tap = runtime.connect('p_first').then(
    () => 'there',
    (error: Error) => error.message,
  );
  await removal;
  assert.match(await tap, /offline/);
  assert.equal(runtime.snapshot().selectedPair, 'p_first');
  assert.equal(runtime.snapshot().phase, 'offline');
  assert.equal(S.sockets, sockets);
  runtime.disconnect();
});

test('a flood as the removal ends is read again on a new socket without an error or a change on screen', async (t) => {
  rig.reset();
  idle();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const generation = runtime.snapshot().generation;
  S.relayOver.remove = async () => {
    for (let i = 0; i < 6000; i++) rig.frame({ pair: 'p_first', ctr: i });
    return {};
  };
  await runtime.unpair('p_second');
  await time.advance(1500);
  assert.deepEqual(ids(runtime), ['p_first']);
  assert.equal(S.sockets, 2);
  assert.equal(runtime.snapshot().phase, 'online');
  assert.equal(runtime.snapshot().error, null);
  assert.equal(runtime.snapshot().generation, generation);
  assert.equal(runtime.snapshot().selectedPair, 'p_first');
  runtime.disconnect();
});

test('removing the computer being waited for ends the wait, and removing while nothing is waited for starts none', async (t) => {
  const { runtime } = await waitingFor(t);
  await runtime.unpair('p_first');
  assert.equal(runtime.snapshot().selectedPair, null);
  assert.equal(runtime.snapshot().reconnect, null);
  runtime.disconnect();
  rig.reset();
  idle();
  const alone = await rig.ready();
  await alone.unpair('p_second');
  assert.equal(alone.snapshot().selectedPair, null);
  assert.equal(alone.snapshot().reconnect, null);
  alone.disconnect();
});
