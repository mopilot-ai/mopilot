// Settings → General → Chats: "Suggest a next message" writes its pref.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, resetCtl, defaultState, useStore, render, row, pick, lastPrefs } from './support/settings-harness.ts';

await setup();
const { createElement: h } = await import('react');
const { Settings } = await import('../src/components/pages/Settings.tsx');

test('the three choices write what they say; "Where built in" leaves it unset', async () => {
  resetCtl();
  useStore.setState(defaultState(), true);
  const { host, unmount } = await render(h(Settings, { section: 'general' }));
  for (const [label, value] of [
    ['Every agent', 'all'],
    ['Off', 'off'],
    ['Where built in', undefined],
  ] as const) {
    await pick(row(host, 'Suggest a next message'), label);
    assert.deepEqual(lastPrefs(), { nextStepSuggestions: value });
  }
  await unmount();
});
