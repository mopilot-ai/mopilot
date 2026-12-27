// Two presses that changed nothing on the page: the MoPilot balance Refresh and a Retry whose read fails again.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { installNativeStub } from './support/ports/native.ts';
import type { MoPilotStatus } from '../src/lib/native';

const signedIn: MoPilotStatus = {
  signedIn: true,
  signingIn: false,
  user: { id: 'u', email: 'u@example.test' },
  balanceMicros: 1_000_000,
  shareUsageData: null,
  modelCaps: null,
  checkedAt: 1,
};
let answer = signedIn;
installNativeStub({ mopilot: { status: async () => signedIn, onEvent: () => {}, refresh: async () => answer } });
const { createElement, act } = await import('react');
// Settings.tsx brings every page with it, the terminal's stylesheet included: its two layout parts are stood in for
mock.module(new URL('../src/components/pages/Settings.tsx', import.meta.url).href, {
  namedExports: {
    Group: ({ children }: { children?: unknown }) => createElement('section', null, children as never),
    Row: ({ children }: { children?: unknown }) => createElement('div', null, children as never),
    Toggle: () => null,
  },
});
mock.module(new URL('../src/session/open.ts', import.meta.url).href, { namedExports: { openMoPilotPage: () => {} } });
const { createRoot } = await import('react-dom/client');
const { MoPilotAccountSettings } = await import('../src/components/pages/MoPilotSettings.tsx');
const { LoadFailed } = await import('../src/components/harness/codex/settingsShared.tsx');
const { useStore } = await import('../src/store/core.ts');

const host = document.body.appendChild(document.createElement('div'));
const root = createRoot(host);
const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === name)!;
const press = (name: string) => act(async () => button(name).click());

test('the balance Refresh says whether it was read', async () => {
  await act(async () => root.render(createElement(MoPilotAccountSettings)));
  await press('Refresh');
  assert.equal(useStore.getState().toasts.at(-1)?.text, "Couldn't reach MoPilot.");
  answer = { ...signedIn, checkedAt: 2 };
  await press('Refresh');
  assert.equal(useStore.getState().toasts.at(-1)?.text, 'Balance is up to date.');
  // a refresh that found the sign-in revoked says nothing of its own
  const toasts = useStore.getState().toasts.length;
  answer = { ...signedIn, signedIn: false, user: null, checkedAt: null };
  await press('Refresh');
  assert.equal(useStore.getState().toasts.length, toasts);
});

test('Retry shows that it read, even when the same failure comes back', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let reads = 0;
  await act(async () =>
    root.render(createElement(LoadFailed, { what: 'list the hooks', error: 'no app-server', retry: () => void reads++ })),
  );
  await press('Retry');
  assert.equal(reads, 1);
  assert.equal(button('Retrying…').disabled, true);
  await act(async () => t.mock.timers.tick(800));
  assert.equal(button('Retry').disabled, false);
});
