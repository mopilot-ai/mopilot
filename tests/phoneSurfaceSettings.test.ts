// The app's one reading of Reduce Transparency and Increase Contrast: read at the first use, followed while the app runs, and told to every screen only when it changed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';

const path = '../mobile/src/ui/ds/useSurface';
const { useSurface } = await import(path);
const g = globalThis as any;

test('glass turns solid with either setting and stronger with Increase Contrast, in every screen at once, and a setting said again draws nothing', async () => {
  g.__phoneReduceTransparency = true;
  const seen: { solid: boolean; strong: boolean }[] = [];
  const Probe = () => (seen.push(useSurface()), null);
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => root.render(createElement('div', null, createElement(Probe), createElement(Probe))));
  await flush();
  assert.deepEqual(seen.slice(-2), [
    { solid: true, strong: false },
    { solid: true, strong: false },
  ]);
  const contrast = (on: boolean) => act(async () => g.__phoneDarkerColorsChange(on));
  await contrast(true);
  assert.deepEqual(seen.at(-1), { solid: true, strong: true });
  const drawn = seen.length;
  await act(async () => g.__phoneReduceTransparencyChange(false));
  assert.equal(seen.length, drawn, 'Increase Contrast alone already makes it solid');
  await contrast(false);
  assert.deepEqual(seen.at(-1), { solid: false, strong: false });
  await act(async () => root.unmount());
  delete g.__phoneReduceTransparency;
});
