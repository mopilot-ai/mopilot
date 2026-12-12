// Host-owned MoMo notification taps, with no desktop routing fallback.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { controllerRig, defer, tick } from './support/phone/push-controller-rig';

test('a stamped MoMo tap stays on its Host, even with a desktop paired, and does not survive unpair', async () => {
  const records = [{ pairId: 'hp', hostKey: 'hk' }];
  const r = controllerRig({
    phase: 'ready',
    direct: { phones: { records: () => records } },
    directMomo: async () => ({ pairId: 'hp', homeId: 'hk' }),
  });
  await r.ctl.start();
  r.handlers.tap({ kind: 'momoNeedsYou', ref: 'opaque', sealedStamp: 'sealed', card: 'card' });
  await tick();
  assert.deepEqual(r.ctl.ui().target, { pairId: 'hp', momo: { homeId: 'hk', card: 'card' } });
  assert.deepEqual(r.calls, []);
  assert.equal(
    r.log.some((entry) => entry.startsWith('connect:')),
    false,
  );
  r.emit();
  assert.equal(r.ctl.ui().target?.pairId, 'hp');
  r.handlers.tap({ kind: 'momoNeedsYou', ref: 'opaque', sealedStamp: 'sealed' });
  await tick();
  assert.deepEqual(r.ctl.ui().target, { pairId: 'hp', momo: { homeId: 'hk' } }, 'a tap without a card opens the same home');
  records.length = 0;
  r.emit();
  assert.equal(r.ctl.ui().target, null);
});

test('a stamped MoMo tap whose Host answers after the enrollment already left is dropped', async () => {
  const r = controllerRig({
    direct: { phones: { records: () => [] } },
    directMomo: async () => ({ pairId: 'hp', homeId: 'hk' }),
  });
  await r.ctl.start();
  r.handlers.tap({ kind: 'momoNeedsYou', ref: 'opaque', sealedStamp: 'sealed' });
  await tick();
  assert.equal(r.ctl.ui().target, null);
});

test('an unavailable, superseded or wrong-account stamped MoMo tap cannot fall back to a desktop', async () => {
  const going = defer();
  const r = controllerRig({
    direct: { phones: { records: () => [{ pairId: 'hp', hostKey: 'hk' }] } },
    directMomo: async (_payload, user) => {
      if (user !== 'u') return null;
      return going.promise;
    },
  });
  await r.ctl.start();
  const push = { kind: 'momoNeedsYou', ref: 'opaque', sealedStamp: 'sealed' };
  r.handlers.tap(push);
  r.state.user = { id: 'other' };
  r.handlers.tap(push);
  await tick();
  going.resolve({ pairId: 'hp', homeId: 'hk' });
  await tick();
  assert.equal(r.ctl.ui().target, null);
  assert.equal(
    r.log.some((entry) => entry.startsWith('connect:')),
    false,
  );
});

test('a stamped MoMo tap whose Host answers after the enrollment already left is dropped', async () => {
  const r = controllerRig({
    direct: { phones: { records: () => [] } },
    directMomo: async () => ({ pairId: 'hp', homeId: 'hk' }),
  });
  await r.ctl.start();
  r.handlers.tap({ kind: 'momoNeedsYou', ref: 'opaque', sealedStamp: 'sealed' });
  await tick();
  assert.equal(r.ctl.ui().target, null);
});
