// Settings → General → "Keep Full access when switching by itself": off by default, the user's own switch, written as its own pref.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setup, resetCtl, defaultState, useStore, render, row, toggle, lastPrefs } from './support/settings-harness.ts';

await setup();
const { createElement: h } = await import('react');
const { Settings } = await import('../src/components/pages/Settings.tsx');

beforeEach(() => {
  resetCtl();
  useStore.setState(defaultState(), true);
});

test('the row is off until the user turns it on, and turns off again', async () => {
  const { host, unmount } = await render(h(Settings, { section: 'general' }));
  const title = 'Keep Full access when switching by itself';
  assert.equal(row(host, title).querySelector('[role=switch]')!.getAttribute('aria-checked'), 'false');
  await toggle(host, title);
  assert.deepEqual(lastPrefs(), { keepFullAccessOnAutoSwitch: true });
  await toggle(host, title);
  assert.deepEqual(lastPrefs(), { keepFullAccessOnAutoSwitch: false });
  await unmount();
});
