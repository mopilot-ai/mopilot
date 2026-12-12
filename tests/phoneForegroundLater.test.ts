// Foreground readers that can wait are held back (#6332 P7), and dropped when the app leaves again or the reader unsubscribes.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mock, test } from 'node:test';

const require = createRequire(new URL('../mobile/package.json', import.meta.url));

let change: (state: string) => void = () => {};
let removed = 0;
mock.module(require.resolve('react-native'), {
  namedExports: {
    AppState: {
      currentState: 'active',
      addEventListener: (_: string, fn: (state: string) => void) => ((change = fn), { remove: () => (removed += 1) }),
    },
  },
});
mock.module(require.resolve('@react-native-community/netinfo'), {
  defaultExport: { configure: () => undefined, addEventListener: () => () => undefined },
});
const lifecyclePath = '../mobile/src/platform/lifecycle';
const laterPath = '../mobile/src/foregroundLater';
const { onForeground } = await import(lifecyclePath);
const { FOREGROUND_LATER } = await import(laterPath);

test('A: a later reader runs after its wait, unless the app left or it unsubscribed', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let ran = 0;
  const off = onForeground(() => (ran += 1), FOREGROUND_LATER.push);
  change('active');
  assert.equal(ran, 0);
  mock.timers.tick(FOREGROUND_LATER.push);
  assert.equal(ran, 1);
  change('active');
  change('background');
  mock.timers.tick(FOREGROUND_LATER.push);
  assert.equal(ran, 1, 'left again: dropped');
  change('active');
  change('active');
  mock.timers.tick(FOREGROUND_LATER.push);
  assert.equal(ran, 2, 'two returns, one run');
  change('active');
  off();
  mock.timers.tick(FOREGROUND_LATER.push);
  assert.equal(ran, 2);
  assert.equal(removed, 1);
  mock.timers.reset();
});
