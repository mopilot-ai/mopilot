// The phone runtime's wiring of "remove this computer" and of the relay telling it a computer removed this phone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig } from './support/phone/runtime-rig.ts';

const S = rig.state;
const idle = () => {
  S.pairingOver = () => ({ status: () => 'idle' });
};
const ids = (runtime: any) => runtime.snapshot().pairs.map((p: any) => p.pairId);

test('an offline phone opens the relay for the removal and deletes the pair', async () => {
  rig.reset();
  idle();
  const runtime = await rig.ready();
  assert.equal(S.sockets, 0);
  await runtime.unpair('p_first');
  assert.equal(S.sockets, 1);
  assert.deepEqual(S.removed, ['p_first']);
  assert.deepEqual(ids(runtime), ['p_second']);
  assert.equal(runtime.snapshot().error, null);
  runtime.disconnect();
});

test('the open connection carries the removal, and only the removed computer’s channel closes', async () => {
  rig.reset();
  idle();
  const runtime = await rig.online();
  const sockets = S.sockets;
  const generation = runtime.snapshot().generation;
  await runtime.unpair('p_second');
  assert.deepEqual(S.removed, ['p_second']);
  assert.equal(S.sockets, sockets);
  assert.equal(rig.session('p_second').closed, true);
  assert.equal(rig.session('p_first').closed, false);
  assert.equal(runtime.snapshot().phase, 'online');
  assert.equal(runtime.snapshot().generation, generation);
  await runtime.unpair('p_first');
  assert.equal(runtime.snapshot().phase, 'offline');
  assert.equal(runtime.snapshot().selectedPair, null);
  assert.deepEqual(runtime.snapshot().pairs, []);
  runtime.disconnect();
});

test('a relay that cannot be reached leaves a note and the pair is gone anyway', async () => {
  rig.reset();
  idle();
  S.relayOver.remove = async () => {
    throw new Error('relay: forbidden');
  };
  const runtime = await rig.ready();
  await runtime.unpair('p_first');
  assert.match(runtime.snapshot().error!, /Remove this phone on your computer as well/);
  assert.deepEqual(ids(runtime), ['p_second']);
  runtime.disconnect();
});

test('removal is refused before the vault opened and while a pairing is unfinished', async () => {
  rig.reset();
  const early = rig.create();
  await assert.rejects(early.unpair('p_first'), /Secure storage unavailable/);
  const waiting = await rig.ready();
  await assert.rejects(waiting.unpair('p_first'), /Finish or cancel pairing first/);
  assert.equal(
    S.pairs.some((p) => p.pairId === 'p_first'),
    true,
  );
  assert.deepEqual(S.removed, []);
  waiting.disconnect();
});

test('a computer that removed this phone disappears from the list; the open one stays until it is the removed one', async () => {
  rig.reset();
  idle();
  const runtime = await rig.online();
  rig.event({ ev: 'pair.removed', pair: 'p_second' });
  await rig.settle(10);
  assert.deepEqual(ids(runtime), ['p_first']);
  assert.equal(runtime.snapshot().phase, 'online');
  assert.match(runtime.snapshot().error!, /no longer paired with this phone\. To add it again/);
  // news of the computer still connected does not wipe the line
  rig.event({ ev: 'machine.presence', pair: 'p_first', state: 'online', at: Date.now() });
  await rig.settle(10);
  assert.match(runtime.snapshot().error!, /no longer paired/);
  rig.event({ ev: 'pair.removed', pair: 'p_first' });
  await rig.settle(10);
  assert.deepEqual(runtime.snapshot().pairs, []);
  assert.match(runtime.snapshot().error!, /no longer paired/);
  assert.equal(runtime.snapshot().phase, 'ready', 'Home offers pairing, not a Retry with nothing to retry');
  runtime.disconnect();
});

test('a storage failure while forgetting a removed computer is shown, not swallowed', async () => {
  rig.reset();
  idle();
  const runtime = await rig.online();
  S.vaultOver.removePair = async () => {
    throw new Error('storage unavailable');
  };
  rig.event({ ev: 'pair.removed', pair: 'p_second' });
  await rig.settle(10);
  assert.equal(runtime.snapshot().phase, 'error');
  assert.match(runtime.snapshot().error!, /storage unavailable/);
  runtime.disconnect();
});

test('the line about a removed computer goes once the person connects another', async () => {
  rig.reset();
  idle();
  const runtime = await rig.online();
  rig.event({ ev: 'pair.removed', pair: 'p_first' });
  await rig.settle(10);
  assert.deepEqual(ids(runtime), ['p_second']);
  assert.equal(runtime.snapshot().phase, 'ready', 'one computer still listed: Home offers it');
  assert.match(runtime.snapshot().error!, /no longer paired/);
  void runtime.reconnect('p_second').catch(() => undefined);
  await rig.settle(10);
  assert.equal(runtime.snapshot().error, null);
  runtime.disconnect();
});

test('a computer removed while the phone was away is forgotten at the next hello, and said', async () => {
  rig.reset();
  idle();
  rig.listing({ p_second: 'online' });
  const runtime = rig.create();
  await runtime.start();
  await runtime.connect('p_first').catch(() => undefined);
  await rig.settle(20);
  assert.deepEqual(ids(runtime), ['p_second'], 'nothing offers the dead one again');
  assert.equal(runtime.snapshot().phase, 'ready');
  assert.match(runtime.snapshot().error!, /no longer paired/);
  runtime.disconnect();
});

test('a computer removed just as the person signs out leaves no line behind', async () => {
  rig.reset();
  idle();
  const runtime = await rig.online();
  rig.event({ ev: 'pair.removed', pair: 'p_first' });
  await runtime.signOut();
  await rig.settle(10);
  assert.deepEqual([runtime.snapshot().phase, runtime.snapshot().error], ['signedOut', null]);
});
