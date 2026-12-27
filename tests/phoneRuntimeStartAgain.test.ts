// A start of the phone's runtime, or a sign-in, that failed can be tried again.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig } from './support/phone/runtime-rig.ts';

const S = rig.state;

test('failed startup is retryable', async () => {
  rig.reset();
  S.openStorage = async () => {
    throw new Error('vault failed');
  };
  const runtime = await rig.ready();
  assert.equal(runtime.snapshot().phase, 'error');
  S.openStorage = async () => ({});
  await runtime.start();
  assert.equal(runtime.snapshot().phase, 'ready');
  assert.equal(runtime.snapshot().error, null);
});

test('retry after a failed browser sign-in returns to signed-out state', async () => {
  rig.reset();
  S.authOver.restore = async () => null;
  S.failAuthorize = true;
  const runtime = await rig.ready();
  await assert.rejects(runtime.signIn(), /authorization failed/);
  assert.equal(runtime.snapshot().phase, 'error');
  await runtime.start();
  assert.equal(runtime.snapshot().phase, 'signedOut');
});
