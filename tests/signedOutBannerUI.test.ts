// The sidebar's signed-out card: shown only when MoPilot signed out by itself, with Sign in, Cancel and Dismiss that reach main.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { installNativeStub } from './support/ports/native.ts';
import type { MoPilotStatus } from '../src/lib/native';

const empty: MoPilotStatus = { signedIn: false, signingIn: false, user: null, balanceMicros: null, shareUsageData: null, modelCaps: null };
const calls: string[] = [];
let answer: () => Promise<{ ok: boolean; error?: string }> = async () => ({ ok: true });
let push: (value: MoPilotStatus) => void;
installNativeStub({
  mopilot: {
    status: async () => empty,
    onEvent: (cb: typeof push) => void (push = cb),
    refresh: async () => {},
    signIn: () => (calls.push('signIn'), answer()),
    signOut: async () => void calls.push('signOut'),
    cancelSignIn: async () => void calls.push('cancel'),
  },
});
const { createElement, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { SignedOutBanner } = await import('../src/components/sidebar/SignedOutBanner.tsx');
const { useStore } = await import('../src/store/core.ts');

const host = document.body.appendChild(document.createElement('div'));
const root = createRoot(host);
const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === name)!;
const press = (name: string) => act(async () => button(name).click());
const show = (patch: Partial<MoPilotStatus>) => act(async () => push({ ...empty, ...patch }));

test('nothing until main says the sign-out was not asked for', async () => {
  await act(async () => root.render(createElement(SignedOutBanner)));
  assert.equal(host.textContent, '');
  await show({ signedOut: null });
  assert.equal(host.textContent, '');
});

test('says why, and Sign in, Dismiss and Cancel reach main', async () => {
  for (const [signedOut, why] of [
    ['ended', 'Your session ended.'],
    ['disabled', 'This account is disabled.'],
    ['unreadable', 'could not be read'],
  ] as const) {
    await show({ signedOut });
    assert.ok(host.textContent!.includes('Signed out of MoPilot'));
    assert.ok(host.textContent!.includes(why), why);
  }
  calls.length = 0;
  await press('Sign in');
  await press('Dismiss');
  await show({ signedOut: 'ended', signingIn: true });
  await press('Cancel');
  assert.deepEqual(calls, ['signIn', 'signOut', 'cancel']);
});

test('a sign-in that fails says so', async () => {
  await show({ signedOut: 'ended' });
  answer = async () => ({ ok: false, error: 'Sign-in timed out.' });
  await press('Sign in');
  assert.equal(useStore.getState().toasts.at(-1)?.text, 'Sign-in timed out.');
});
