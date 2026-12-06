// The rebuilt reply in the app with the native text view: a table's cells are native, and a sideways drag on the table forgets a touch that began on one, so its long press is answered again.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';

const require = createRequire(new URL('../mobile/package.json', import.meta.url));
mock.module(require.resolve('expo'), { namedExports: { requireNativeView: () => () => createElement('div', { 'data-native': true }) } });
await import(String('../mobile/src/platform/selectableTextNative'));
const { MarkdownV2 } = await import(String('../mobile/src/components/MarkdownV2'));
const { nativeGate } = await import(String('../mobile/src/presentation/nativeGate'));

test('a table drawn natively: a drag on its scroller clears the touch a native cell claimed', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const menu = { copyMessage: () => undefined, selectText: () => undefined };
  await act(async () => root.render(createElement(MarkdownV2, { text: '| a |\n|---|\n| 1 |', inPlace: menu, onBlock: () => undefined })));
  await flush();
  assert.ok(host.querySelector('[data-native]'));
  nativeGate.touch(true);
  assert.equal(nativeGate.touchedNative(), true);
  await act(async () => {
    for (const el of host.querySelectorAll('div')) (el as any).__touchStartCapture?.();
  });
  assert.equal(nativeGate.touchedNative(), false);
  await act(async () => root.unmount());
});
