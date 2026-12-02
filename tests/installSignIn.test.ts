// An installed harness's sign-in in its install card (src/components/harness/InstallSignIn.tsx): the ways to sign in,
// the wait for the browser with Cancel, and a terminal login, over the same fakes as the other-harnesses page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ctl, calls, store, harness, h, act, render, click, byText, maybeText } from './support/other-harnesses-harness.ts';

const { InstallSignIn } = await import('../src/components/harness/InstallSignIn.tsx');
const { SignInChoices } = await import('../src/components/harness/basic/SignInChoices.tsx');

const agy = (o: any = {}) =>
  harness({
    id: 'agy',
    label: 'AGY',
    state: 'signin',
    login: true,
    signIn: { primary: 'oauth-personal' },
    authMethods: [{ id: 'oauth-personal', name: 'Log in with Google' }],
    ...o,
  });

test('after an install: Sign in with Google is there at once, the terminal once it fails; while it waits on the browser, Cancel; a terminal login re-checks', async () => {
  ctl.loginFor = { 'agy:terminal': { command: ['agy', 'acp', '--login'], title: 'AGY login' } };
  store.setState({ basicSignIns: {} });
  const v = await render(h(InstallSignIn, { h: agy() }));
  calls.length = 0;
  // its one way, in the verb every sign-in uses; no other way is offered until it fails (no More)
  assert.equal(maybeText(v.host, 'Sign in in a terminal'), null);
  assert.equal(maybeText(v.host, 'More'), null);
  ctl.authFailure = 'AGY: Authentication required';
  await click(byText(v.host, 'Sign in with Google'));
  assert.deepEqual(calls, [['auth', 'agy', 'oauth-personal', { quiet: true }]]);
  ctl.authFailure = null;
  await click(byText(v.host, 'Sign in in a terminal'));
  assert.equal(v.host.querySelector('[data-term]')!.textContent, 'agy acp --login');
  assert.equal(maybeText(v.host, 'Try again'), null, 'the terminal stands in for the buttons');
  calls.length = 0;
  await act(async () => ctl.exitTerm!());
  assert.deepEqual(calls, [['recheck', 'agy']]);
  await v.unmount();
  store.setState({ basicSignIns: { agy: 'oauth-personal' } });
  const w = await render(h(InstallSignIn, { h: agy() }));
  assert.match(w.host.querySelector('.signin-waiting')!.textContent!, /^Finish signing in in your browser…Cancel$/);
  calls.length = 0;
  await click(byText(w.host, 'Cancel'));
  assert.deepEqual(calls, [['cancelSignIn', 'agy']]);
  await w.unmount();
  store.setState({ basicSignIns: {} });
});

test('a harness with no way to sign in itself shows nothing to click', async () => {
  const v = await render(h(InstallSignIn, { h: agy({ authMethods: [], login: null, signIn: undefined }) }));
  assert.equal(v.host.querySelector('button'), null);
  await v.unmount();
});

test('the primary-sign-in choices show nothing for a harness that names none (its own list renders its methods)', async () => {
  const flat = agy({ signIn: undefined });
  const v = await render(h(SignInChoices, { h: flat, s: {} as any, main: 'a' }));
  assert.equal(v.host.innerHTML, '');
  await v.unmount();
});

test('a terminal fallback its owner refuses says why in a toast, and opens nothing', async () => {
  ctl.loginFor = { 'agy:terminal': { command: null, title: 'AGY login', reason: 'Open Settings and choose Repair for AGY.' } };
  store.setState({ basicSignIns: {} });
  const v = await render(h(InstallSignIn, { h: agy() }));
  ctl.authFailure = 'AGY: Authentication required';
  await click(byText(v.host, 'Sign in with Google'));
  ctl.authFailure = null;
  calls.length = 0;
  await click(byText(v.host, 'Sign in in a terminal'));
  assert.deepEqual(calls, [['toast', 'Open Settings and choose Repair for AGY.', 'error']]);
  assert.equal(v.host.querySelector('[data-term]'), null);
  await v.unmount();
});
