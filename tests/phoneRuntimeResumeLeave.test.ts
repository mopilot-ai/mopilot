// A sign-out or a disconnect while start() still reads the saved messages back: when that read then fails, the phone is not left "resuming".
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig } from './support/phone/runtime-rig.ts';

const S = rig.state;
const kept = { user: 'user', items: [{ id: 'saved-message', chatId: 'c1', pairId: 'p_first', text: 'hi', at: Date.now() }] };

for (const leave of ['signOut', 'disconnect'] as const)
  test(`${leave} while the saved messages are read back leaves nothing resuming when that read then fails`, async () => {
    rig.reset();
    let release: (saved: unknown) => void = () => {};
    S.vaultOver = { getOutbox: () => new Promise((resolve) => (release = resolve)) };
    S.lastPair = 'p_first';
    S.dial = 'hang';
    const runtime = rig.create();
    let thrown = false;
    runtime.subscribe(() => {
      if (thrown || !runtime.snapshot().outbox.length) return;
      thrown = true;
      throw new Error('a listener failed');
    });
    const started = runtime.start();
    await rig.settle(20);
    assert.equal(runtime.snapshot().resuming, true);
    const left = leave === 'signOut' ? runtime.signOut() : runtime.disconnect();
    await rig.settle(20);
    release(kept);
    await Promise.all([started, left]);
    await rig.settle(20);
    assert.deepEqual([thrown, !!runtime.snapshot().resuming], [true, false]);
    runtime.disconnect();
  });
