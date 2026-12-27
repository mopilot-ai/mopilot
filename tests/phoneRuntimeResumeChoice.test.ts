// A computer the person chooses while the app is still reading back the one used last: the person's choice stands, also when it is still on its way in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig, TEST_RELAY } from './support/phone/runtime-rig.ts';

const S = rig.state;
const deferred = () => {
  let resolve!: (v: any) => void;
  const promise = new Promise<any>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

test('a choice whose keys are still being read is not overruled by the automatic return to the last computer', async () => {
  rig.reset();
  S.distinctIds = true;
  rig.listing({ p_first: 'online', p_second: 'online' });
  const last = deferred();
  S.vaultOver.getLastPair = () => last.promise;
  const runtime = rig.create();
  const started = runtime.start();
  await rig.settle(10);
  assert.equal(runtime.snapshot().phase, 'ready');
  const keys = deferred();
  S.vaultOver.getPair = async (id: string) => {
    if (id === 'p_second') await keys.promise;
    return S.pairs.find((p: any) => p.pairId === id) ?? null;
  };
  const chosen = runtime.connect('p_second');
  await rig.settle(5);
  last.resolve('p_first');
  await rig.settle(10);
  keys.resolve(undefined);
  await Promise.all([started, chosen]);
  assert.equal(runtime.snapshot().selectedPair, 'p_second');
  assert.equal(runtime.snapshot().phase, 'online');
  assert.equal(!!runtime.snapshot().resuming, false);
  runtime.disconnect();
});

test('with no choice made the app returns to the computer used last', async () => {
  rig.reset();
  rig.listing({ p_first: 'online', p_second: 'online' });
  S.lastPair = 'p_second';
  const runtime = await rig.ready();
  await rig.settle(10);
  assert.equal(runtime.snapshot().selectedPair, 'p_second');
  runtime.disconnect();
});

test('a computer paired under another spelling of the relay’s address is the same one at the next start', async () => {
  rig.reset();
  rig.listing({ p_first: 'online' });
  // the pairing takes a code whose address is this relay's, however it is written; the start must not be stricter
  S.pairs = [{ pairId: 'p_first', macId: 'mac1', relay: TEST_RELAY.replace('://relay.', '://RELAY.') }];
  assert.notEqual(S.pairs[0].relay, TEST_RELAY);
  S.lastPair = 'p_first';
  const runtime = await rig.ready();
  await rig.settle(10);
  assert.deepEqual([runtime.snapshot().selectedPair, runtime.snapshot().phase], ['p_first', 'online']);
  runtime.disconnect();
});
