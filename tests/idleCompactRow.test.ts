// Settings → Claude Code → Advanced: the switch for compacting long idle chats is off until turned on and saves the choice.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { mount, click, settingsStubs, fakeStore, iconStubs } from './support/harness-ui-kit.ts';
import { stubStore } from './support/stubs.ts';

const { createElement: h } = await import('react');
const calls: any[] = [];
const store = fakeStore<any>({ prefs: { compactIdleChats: false } });
stubStore({ getState: store.get, setPrefs: (p: unknown) => calls.push(['setPrefs', p]), useStore: store.useStore });
mock.module('../src/components/ui/icons.tsx', { namedExports: iconStubs() });
mock.module('../src/components/pages/Settings.tsx', { namedExports: settingsStubs });
const { IdleCompactRow } = await import('../src/components/harness/claude/IdleCompactRow.tsx');

test('the row is off by default, turns on with a click and saves it as a preference', async () => {
  const r = await mount(h(IdleCompactRow as any));
  assert.match(r.host.textContent!, /Compact long idle chats before their cache expires/);
  const toggle = r.host.querySelector('[role=switch]') as HTMLButtonElement;
  assert.equal(toggle.getAttribute('aria-checked'), 'false');
  await click(toggle);
  assert.deepEqual(calls.at(-1), ['setPrefs', { compactIdleChats: true }]);
  await r.unmount();
});
