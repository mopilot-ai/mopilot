// The foreground adapter tells how long the app was away: from the first moment it left the front until it was active again.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mock, test } from 'node:test';

const require = createRequire(new URL('../mobile/package.json', import.meta.url));
const lifecycleModulePath = '../mobile/src/platform/lifecycle.ts';
let appState: ((state: string) => void) | null = null;
const AppStateMock = {
  currentState: 'background',
  addEventListener: (_event: string, fn: any) => {
    appState = fn;
    return { remove() {} };
  },
};
mock.module(require.resolve('react-native'), {
  namedExports: {
    AppState: AppStateMock,
  },
});
const network: { fire: ((state: object) => void) | null; removed: number } = { fire: null, removed: 0 };
const configured: { reachabilityShouldRun(): boolean }[] = [];
mock.module(require.resolve('@react-native-community/netinfo'), {
  defaultExport: {
    configure: (c: { reachabilityShouldRun(): boolean }) => void configured.push(c),
    addEventListener: (fn: (state: object) => void) => {
      network.fire = fn;
      fn({ type: 'wifi' }); // NetInfo reports the state it starts in as soon as it is listened to
      return () => void network.removed++;
    },
  },
});
const { isActive, netTypeOf, onForeground } = await import(lifecycleModulePath);

test('the listener is told how long the app was away, counted from the first time it left the front', () => {
  let clock = 1_000;
  const now = mock.method(Date, 'now', () => clock);
  const away: number[] = [];
  const off = onForeground((ms: number) => away.push(ms));
  appState!('inactive');
  clock += 400;
  appState!('background'); // inactive then background is one absence, from the first
  clock += 59_600;
  appState!('active');
  assert.deepEqual(away, [60_000]);
  // a plain pull of the control centre is short, and the next absence counts from its own start
  clock += 5_000;
  appState!('inactive');
  clock += 300;
  appState!('active');
  assert.deepEqual(away, [60_000, 300]);
  // active again with no absence in between says nothing was missed
  appState!('active');
  assert.deepEqual(away, [60_000, 300, 0]);
  off();
  now.mock.restore();
});

test('the app is in front only while its state is active', () => {
  assert.equal(isActive(), false);
  AppStateMock.currentState = 'active';
  assert.equal(isActive(), true);
});

test('the network is told as the phone starts listening and again at every change, named by kind', () => {
  const nets: string[] = [];
  const off = onForeground(
    () => undefined,
    0,
    (net: string) => void nets.push(net),
  );
  assert.deepEqual(nets, ['wifi'], 'the state it starts in is told once');
  network.fire!({ type: 'cellular', isConnected: true });
  network.fire!({ type: 'none' });
  network.fire!({ type: 'wifi', isConnected: false });
  network.fire!({ type: 'unknown', isConnected: null });
  network.fire!({ type: 'ethernet', isConnected: true });
  assert.deepEqual(nets, ['wifi', 'cellular', 'none', 'none', 'unknown', 'other']);
  off();
  assert.equal(network.removed, 1);
  network.removed = 0;
  onForeground(() => undefined)();
  assert.equal(network.removed, 0, 'a listener that asks for no network news does not listen to it');
});

test('netTypeOf names the network the system reports', () => {
  assert.equal(netTypeOf({ type: 'wifi', isConnected: true }), 'wifi');
  assert.equal(netTypeOf({ type: 'cellular', isConnected: true }), 'cellular');
  assert.equal(netTypeOf({ type: 'none', isConnected: false }), 'none');
  assert.equal(netTypeOf({ type: 'wifi', isConnected: false }), 'none');
  assert.equal(netTypeOf({ type: 'vpn', isConnected: true }), 'other');
});

test('the app going behind is told once per absence, and a pulled control centre is not that', () => {
  let behind = 0;
  const off = onForeground(
    () => undefined,
    0,
    undefined,
    () => void behind++,
  );
  appState!('inactive');
  assert.equal(behind, 0);
  appState!('background');
  assert.equal(behind, 1);
  appState!('active');
  appState!('inactive');
  appState!('active');
  assert.equal(behind, 1);
  off();
});

test('an app started behind the lock screen says so at once', () => {
  const state = AppStateMock.currentState;
  AppStateMock.currentState = 'background';
  let behind = 0;
  onForeground(
    () => undefined,
    0,
    undefined,
    () => void behind++,
  )();
  assert.equal(behind, 1);
  AppStateMock.currentState = 'active';
  onForeground(
    () => undefined,
    0,
    undefined,
    () => void behind++,
  )();
  assert.equal(behind, 1, 'in front: nothing to say');
  AppStateMock.currentState = state;
});

test('the network library is told to make no reachability requests of its own', () => {
  assert.deepEqual(
    configured.map((c) => c.reachabilityShouldRun()),
    [false],
  );
});
