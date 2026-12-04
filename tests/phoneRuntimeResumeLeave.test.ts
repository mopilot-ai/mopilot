// A sign-out or a disconnect while start() still reads the saved messages back: when that read then fails, the phone is not left "resuming".
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { TEST_RELAY } from './support/phone/testRelay.ts';
import { withRelay } from './support/phoneAuthFake.ts';
const runtimeModulePath = '../mobile/src/runtime.ts';

let savedOutbox: Promise<unknown> = new Promise(() => undefined);
mock.module('../mobile/src/platform/crypto.ts', { namedExports: { phonePrimitives: () => ({ randomBytes: () => new Uint8Array(16) }) } });
mock.module('../mobile/src/platform/lifecycle.ts', { namedExports: { onForeground: () => () => {} } });
mock.module('../mobile/src/platform/auth.ts', { namedExports: { authorize: async () => ({}), refresh: async () => ({}) } });
mock.module('../mobile/src/platform/vault.ts', { namedExports: { openVaultStorage: async () => ({}) } });
mock.module('../shared/remote/phoneVault.mjs', {
  namedExports: {
    createPhoneVault: () => ({
      pairs: async () => [{ pairId: 'p', macId: 'mac', relay: TEST_RELAY }],
      getPending: async () => null,
      getLastPair: async () => 'p',
      setLastPair: async () => {},
      getOutbox: async () => savedOutbox,
      setOutbox: async () => {},
    }),
  },
});
mock.module('../shared/remote/phoneAuth.mjs', {
  namedExports: {
    createPhoneAuth: () =>
      withRelay({
        restore: async () => ({ user: { id: 'user' } }),
        token: async () => 'token',
        expiresAt: () => Date.now() + 900000,
        signOut: async () => {},
      }),
  },
});
mock.module('../shared/remote/phonePairing.mjs', {
  namedExports: { createPhonePairing: () => ({ status: () => 'idle', cancel: () => {} }) },
});
const { createMobileRuntime } = await import(runtimeModulePath);

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};
const kept = { user: 'user', items: [{ id: 'saved-message', chatId: 'c1', pairId: 'p', text: 'hi', at: Date.now() }] };

for (const leave of ['signOut', 'disconnect'] as const)
  test(`${leave} while the saved messages are read back leaves nothing resuming when that read then fails`, async () => {
    let release: (saved: unknown) => void = () => {};
    savedOutbox = new Promise((resolve) => (release = resolve));
    const runtime = createMobileRuntime(TEST_RELAY);
    let thrown = false;
    runtime.subscribe(() => {
      if (thrown || !runtime.snapshot().outbox.length) return;
      thrown = true;
      throw new Error('a listener failed');
    });
    const started = runtime.start();
    await settle();
    assert.equal(runtime.snapshot().resuming, true);
    const left = leave === 'signOut' ? runtime.signOut() : runtime.disconnect();
    await settle();
    release(kept);
    await Promise.all([started, left]);
    await settle();
    assert.deepEqual([thrown, !!runtime.snapshot().resuming], [true, false]);
    runtime.disconnect();
  });
