// Settings → Quick Chat: a saved shortcut that another app holds says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, responses, useStore, render, text, row, toggle, flush } from './support/settings-harness.ts';

await setup();
const { createElement: h } = await import('react');
const { Settings } = await import('../src/components/pages/Settings.tsx');

test('a saved shortcut another app holds says so instead of looking on', async () => {
  responses['win.miniShortcut'] = false;
  useStore.setState({ prefs: { ...useStore.getState().prefs, miniShortcut: true } });
  const { host, unmount } = await render(h(Settings, { section: 'mini' }));
  await flush();
  const desc = () => text(row(host, 'Quick Chat shortcut').querySelector('.settings-row-desc'));
  assert.equal(desc(), '[\u2325Space] is used by another app');
  // turned off, the row is the plain shortcut again
  await toggle(host, 'Quick Chat shortcut');
  await flush();
  assert.equal(desc(), '[\u2325Space]');
  // turning it on while the keys are still held leaves it off
  await toggle(host, 'Quick Chat shortcut');
  await flush();
  assert.equal(useStore.getState().prefs.miniShortcut, false);
  await unmount();
});
