// The runtime and the phone's own paths to its Hosts (X3, X4): they are opened with the vault, asked at launch (once signed in) and on every return to the front, and given the host-chat flag the app hands over.
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { deferred } from './support/async-scenarios.ts';

let probes = 0;
const lane: string[] = [];
let restoreDirect = async () => {};
let retireDirect = async () => {};
// the phone's own paths are checked in their own tests; here only that the runtime opens and asks them (#4604)
mock.module('../mobile/src/remote/directHosts.ts', {
  namedExports: {
    createDirectHosts: (options: any) => ({
      options,
      async restore() {
        await restoreDirect();
        this.probe();
      },
      afterSignOut: () => retireDirect(),
      probe: () => void probes++,
      returned: (awayMs: number) => void lane.push(`returned ${awayMs}`),
      left: () => void lane.push('left'),
      network: (net: string) => void lane.push(`network ${net}`),
    }),
  },
});
const rigPath = './support/phone/runtime-rig.ts';
const runtimePath = '../mobile/src/runtime.ts';
const { rig, TEST_RELAY } = await import(rigPath);
const { createMobileRuntime } = await import(runtimePath);

test('the phone asks its enrolled machines when its paths open and every time it returns to the front', async () => {
  rig.reset();
  probes = 0;
  const runtime = rig.create();
  await runtime.start();
  assert.equal(probes, 1, 'at launch, so a machine reads right before its page is opened');
  rig.foreground(30_000);
  assert.equal(probes, 2, 'and when the app comes back');
  rig.foreground(0);
  assert.equal(probes, 3, 'whatever the time away');
  // with no sign-in to restore a probe would read every machine as away: it waits for one
  probes = 0;
  rig.state.signedIn = false;
  const signedOut = rig.create();
  await signedOut.start();
  assert.equal(probes, 0);
});

test('the Host lane hears of the app leaving, coming back and the network changing, and the probe follows the return', async () => {
  rig.reset();
  const runtime = rig.create();
  await runtime.start();
  lane.length = 0;
  probes = 0;
  rig.background();
  rig.network('cellular');
  rig.foreground(12_000);
  assert.deepEqual(lane, ['left', 'network cellular', 'returned 12000']);
  assert.equal(probes, 1);
});

test('the phone’s own paths exist once the vault is open, and not before', async () => {
  rig.reset();
  const runtime = createMobileRuntime(TEST_RELAY);
  assert.equal(runtime.direct, null);
  await runtime.start();
  assert.ok(runtime.direct);
});

test('the signed-in snapshot waits for local Host records, and sign-out waits for the old connections to retire', async () => {
  rig.reset();
  const reading = deferred<void>();
  const read = deferred<void>();
  const retiring = deferred<void>();
  const retired = deferred<void>();
  restoreDirect = () => (reading.resolve(), read.promise);
  retireDirect = () => (retiring.resolve(), retired.promise);
  try {
    const runtime = rig.create();
    const start = runtime.start();
    await reading.promise;
    assert.equal(runtime.snapshot().user, null, 'do not render signed-in onboarding before local Host records are available');
    read.resolve();
    await start;
    assert.equal(runtime.snapshot().user?.id, 'user');
    const signOut = runtime.signOut();
    await retiring.promise;
    assert.equal(runtime.snapshot().user?.id, 'user');
    retired.resolve();
    await signOut;
    assert.equal(runtime.snapshot().phase, 'signedOut');
  } finally {
    restoreDirect = async () => {};
    retireDirect = async () => {};
  }
});

test('the host-chat flag the app hands the runtime is loaded with the vault and given to the phone’s own paths', async () => {
  rig.reset();
  const log: string[] = [];
  const flag = {
    load: async () => void log.push('load'),
    on: () => true,
    why: () => 'build',
    told: () => undefined,
    subscribe: () => () => undefined,
  };
  const runtime = createMobileRuntime(undefined, false, flag);
  await runtime.start();
  assert.deepEqual(log, ['load']);
  assert.equal(runtime.direct.options.hostChat, flag);
  const failing = createMobileRuntime(undefined, false, { ...flag, load: () => Promise.reject(new Error('keychain')) });
  await failing.start();
  assert.ok(failing.direct, 'a flag that cannot load does not stop the phone');
});
