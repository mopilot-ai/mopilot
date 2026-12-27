// Control other devices while Host is switched on but nobody is signed in: one row that signs in, says it is running, can be cancelled and says why it failed; the SSH hosts wait.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup,
  resetCtl,
  responses,
  calls,
  ctl,
  useStore,
  defaultState,
  render,
  click,
  button,
  text,
  act,
  flush,
} from './support/settings-harness.ts';

await setup();
const { createElement: h } = await import('react');
const { OtherDevices } = await import('../src/components/pages/settings/OtherDevices.tsx');

beforeEach(() => {
  resetCtl();
  const base = defaultState();
  useStore.setState({ ...base, prefs: { ...base.prefs, sshHosts: ['me@box'] } }, true);
  ctl.flags['host.enabled'] = true;
  ctl.mopilot = { signedIn: false, signingIn: false };
  Object.assign(responses, { 'host.access': false, 'host.onAccess': () => () => undefined, 'mopilot.cancelSignIn': undefined });
});

async function open(t: any) {
  const view = await render(h(OtherDevices));
  t.after(() => view.unmount());
  await flush(3);
  return view;
}

test('one row to sign in, and no saved address while nobody can tell which are machines', async (t) => {
  responses['mopilot.signIn'] = { ok: true };
  const view = await open(t);
  assert.equal(text(view.host), 'Your other computersSign in to MoPilot to run chats on them.Sign in');
  await click(button(view.host, 'Sign in'));
  assert.equal(calls.filter((c) => c[0] === 'mopilot.signIn').length, 1);
  assert.equal(view.host.querySelector('[role=alert]'), null);
});

test('a failed sign-in says why on the row, a thrown one too', async (t) => {
  responses['mopilot.signIn'] = { ok: false, error: 'Sign-in timed out.' };
  const view = await open(t);
  await click(button(view.host, 'Sign in'));
  assert.equal(text(view.host.querySelector('[role=alert]')), 'Sign-in timed out.');
  responses['mopilot.signIn'] = () => Promise.reject(new Error('No browser'));
  await click(button(view.host, 'Sign in'));
  assert.equal(text(view.host.querySelector('[role=alert]')), 'No browser.');
});

test('while it runs the row says so with Cancel, and a cancelled sign-in is no error', async (t) => {
  let finish: (v: unknown) => void = () => undefined;
  responses['mopilot.signIn'] = () => new Promise((r) => (finish = r));
  const view = await open(t);
  await click(button(view.host, 'Sign in'));
  ctl.mopilot = { signedIn: false, signingIn: true };
  await view.rerender(h(OtherDevices));
  assert.match(text(view.host), /Finish in your browser…/);
  await click(button(view.host, 'Cancel'));
  assert.equal(calls.filter((c) => c[0] === 'mopilot.cancelSignIn').length, 1);
  await act(async () => finish({ ok: false, error: 'Cancelled.' }));
  ctl.mopilot = { signedIn: false, signingIn: false };
  await view.rerender(h(OtherDevices));
  assert.equal(view.host.querySelector('[role=alert]'), null);
});

test('switched off, without the service, or signed in with the gate closed: the SSH hosts stand alone', async (t) => {
  for (const [flag, account] of [
    [false, { signedIn: false }],
    [true, { signedIn: false, unavailable: true }],
    [true, { signedIn: true }],
  ] as const) {
    ctl.flags['host.enabled'] = flag;
    ctl.mopilot = account;
    const view = await open(t);
    assert.match(text(view.host), /SSH hosts.*me@box.*Open terminal/);
    assert.doesNotMatch(text(view.host), /Your other computers/);
  }
});

test('nothing is drawn before the account has been read', async (t) => {
  ctl.mopilotKnown = false;
  const view = await open(t);
  assert.equal(text(view.host), '');
});
