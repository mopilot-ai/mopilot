// What the relay says of the computers of an account beside the chosen one: presence nobody can use, news older than an event, a frame that cannot be read; none of it takes the chosen connection down.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig, TEST_RELAY } from './support/phone/runtime-rig.ts';
import { waitFor } from './support/waitFor.ts';

const S = rig.state;
const receives = new Map<string, () => Promise<void>>();
async function setup() {
  rig.reset();
  receives.clear();
  S.pairs = ['p_first000', 'p_second00'].map((pairId) => ({ pairId, macId: pairId, relay: TEST_RELAY }));
  rig.listing({ p_first000: 'online', p_second00: 'online' });
  S.sessionOver.receive = async (frame: { pair: string }) => {
    await receives.get(frame.pair)?.();
  };
  const runtime = rig.create();
  await runtime.start();
  return runtime;
}
const tick = () => rig.settle(1);

test('malformed, unknown and online presence notifications cannot retire the selected connection', async () => {
  const runtime = await setup();
  try {
    await runtime.connect('p_first000');
    for (const event of [
      null,
      [],
      {},
      { ev: 'pair.removed' },
      { ev: 'mailbox.dropped', pair: [] },
      { ev: 'pair.removed', pair: 'unknown' },
      { ev: 'machine.presence', pair: 'p_first000' },
      { ev: 'machine.presence', pair: 'p_first000', state: 'unexpected' },
      { ev: 'machine.presence', pair: 'p_first000', state: 'online' },
      { ev: 'machine.presence', pair: 'p_second00', state: 'gone' },
    ]) {
      rig.event(event);
      assert.equal(runtime.snapshot().phase, 'online', JSON.stringify(event));
    }
    rig.event({ ev: 'machine.presence', pair: 'p_first000', state: 'sleeping' });
    assert.equal(runtime.snapshot().phase, 'offline');
  } finally {
    runtime.disconnect();
  }
});

test('a computer that goes away as the hello arrives stays away: the stale hello neither shows it online nor connects (#3248)', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  // the wait before a dial is random (up to 2 s after the second loss in a row)
  const until = async (met: () => boolean) => {
    await waitFor(met, 'the runtime to get there', { step: () => time.advance(100) });
    await time.advance(300);
  };
  const runtime = await setup();
  try {
    S.onHello = () => rig.event({ ev: 'machine.presence', pair: 'p_first000', state: 'gone', at: 500 });
    await assert.rejects(runtime.connect('p_first000'), /offline/);
    const snap = runtime.snapshot();
    assert.notEqual(snap.phase, 'online');
    assert.deepEqual(snap.presence.p_first000, { state: 'gone', lastSeen: 500 });
    assert.equal(snap.presence.p_second00.state, 'online', 'a pair no event spoke for follows the hello');
    // the next socket, with no event on the way, takes its hello again
    S.onHello = null;
    rig.close();
    await until(() => S.sockets === 2);
    assert.equal(S.sockets, 2);
    assert.equal(runtime.snapshot().phase, 'online');
    assert.equal(runtime.snapshot().presence.p_first000.state, 'online');
    rig.listing({ p_first000: 'gone', p_second00: 'online' });
    S.onHello = () => rig.event({ ev: 'machine.presence', pair: 'p_first000', state: 'online' });
    rig.close();
    await until(() => S.sockets === 3);
    assert.equal(S.sockets, 3);
    assert.equal(runtime.snapshot().phase, 'online', 'a newer online event overrides a stale offline hello');
    assert.equal(runtime.snapshot().reconnect, null);
  } finally {
    S.onHello = null;
    runtime.disconnect();
  }
});

test('a failed inactive receive and an unknown frame leave the selected computer online', async () => {
  const runtime = await setup();
  try {
    await runtime.connect('p_first000');
    const inactive = rig.session('p_second00');
    receives.set('p_second00', async () => Promise.reject(new Error('retired ratchet')));
    rig.frame({ pair: 'p_second00', ctr: 1 });
    await tick();
    assert.equal(inactive.closed, true);
    assert.equal(runtime.snapshot().phase, 'online');
    rig.frame({ pair: 'unknown', ctr: 1 });
    await tick();
    assert.equal(runtime.snapshot().phase, 'online');
    receives.set('p_first000', async () => Promise.reject(new Error('active receive failed')));
    rig.frame({ pair: 'p_first000', ctr: 1 });
    await tick();
    assert.equal(runtime.snapshot().phase, 'error');
    assert.match(runtime.snapshot().error!, /active receive failed/);
  } finally {
    runtime.disconnect();
  }
});

test('an old inactive receive failure cannot close a replacement channel', async () => {
  const runtime = await setup();
  let reject!: (error: Error) => void;
  const gate = new Promise<void>((_resolve, no) => {
    reject = no;
  });
  try {
    await runtime.connect('p_first000');
    const old = rig.session('p_second00');
    receives.set('p_second00', () => gate);
    rig.frame({ pair: 'p_second00', ctr: 1 });
    await tick();
    runtime.disconnect();
    await runtime.connect('p_first000');
    const replacement = rig.session('p_second00');
    assert.notEqual(replacement, old);
    assert.equal(old.closed, true);
    reject(new Error('old receive failed'));
    await tick();
    assert.equal(runtime.snapshot().phase, 'online');
    assert.equal(replacement.closed, false);
  } finally {
    runtime.disconnect();
  }
});
