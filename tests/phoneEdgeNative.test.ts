// The system's own scroll edge: a build whose native shell has the view uses it, any other draws the fade instead.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import './support/phone/component-kit';

const require = createRequire(new URL('../mobile/package.json', import.meta.url));
const view = () => null;
let built = true;
mock.module(require.resolve('expo'), {
  namedExports: {
    requireNativeView: (name: string) => {
      assert.equal(name, 'MoPilotEdge');
      if (!built) throw new Error('no such view');
      return view;
    },
  },
});
const nativePath = '../mobile/src/platform/edgeNative.ts';
const fadePath = '../mobile/src/ui/ds/Fade';
const { systemEdgeAvailable } = await import(fadePath);

test('the system’s edge is there only in a build that has its native view', async () => {
  assert.equal(systemEdgeAvailable(false), false, 'none before the app’s entry registered it');
  const { nativeEdgeView } = await import(nativePath);
  assert.equal(systemEdgeAvailable(false), true);
  assert.equal(nativeEdgeView(), view);
  built = false;
  assert.equal(nativeEdgeView(), null);
});
