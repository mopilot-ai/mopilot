// Settings → Other harnesses for a harness whose quirks name a primary sign-in (Antigravity's Google sign-in):
// that one button, the other ways named as links under it, a one-line failure with Try again, and the wait for the browser;
// signed in, Switch account alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ctl,
  calls,
  store,
  harness,
  status,
  rowOf,
  open,
  h,
  act,
  render,
  click,
  byText,
  maybeText,
  OtherHarnesses,
} from './support/other-harnesses-harness.ts';

/** Antigravity as its probe lists it: its Google sign-in is the one named button, the rest named under it. */
const agyRow = (o: any = {}) =>
  harness({
    id: 'agy',
    label: 'AGY',
    state: 'signin',
    login: true,
    signIn: { primary: 'oauth-personal' },
    authMethods: [
      { id: 'oauth-business', name: 'Log in with Gemini Enterprise', description: 'for work' },
      { id: 'gemini-api-key', name: 'Gemini API key' },
      { id: 'oauth-personal', name: 'Log in with Google' },
    ],
    ...o,
  });

test('a harness with a primary sign-in shows it as the one button, the other ways named under it, the terminal once it fails', async () => {
  ctl.loginFor = { 'agy:terminal': { command: ['agy', 'acp', '--login'], title: 'AGY login' } };
  ctl.authFailure = null;
  store.setState({ basicSignIns: {}, basicHarnesses: [agyRow()] });
  const v = await render(h(OtherHarnesses));
  const r = rowOf(v.host, 'agy');
  const google = byText(r, 'Sign in with Google');
  assert.equal(google.className, 'btn-pill primary');
  // the other ways are links, in the same verb, never behind a More
  const links = () => [...r.querySelectorAll('.signin-others .text-link')].map((e) => e.textContent);
  assert.deepEqual(links(), ['Sign in with Gemini Enterprise', 'Gemini API key']);
  assert.equal(byText(r, 'Sign in with Gemini Enterprise').title, 'for work');
  assert.equal(maybeText(r, 'More'), null);
  // each is its name alone: no setup line about environment variables
  assert.doesNotMatch(r.textContent!, /GEMINI_API_KEY|shell/);
  calls.length = 0;
  await click(google);
  assert.deepEqual(calls, [['auth', 'agy', 'oauth-personal', { quiet: true }]], 'ACP authenticate, not the terminal');
  assert.equal(r.querySelector('[data-term]'), null);
  calls.length = 0;
  await click(byText(r, 'Gemini API key'));
  assert.deepEqual(calls, [['auth', 'agy', 'gemini-api-key', { quiet: true }]]);
  // the paste-code terminal login is only the way out of a failed sign-in; it re-checks on exit
  ctl.authFailure = 'AGY: Authentication required';
  await click(google);
  ctl.authFailure = null;
  await click(byText(r, 'Sign in in a terminal'));
  assert.equal(r.querySelector('[data-term]')!.textContent, 'agy acp --login');
  calls.length = 0;
  await act(async () => ctl.exitTerm!());
  assert.deepEqual(calls, [['recheck', 'agy']]);
  await v.unmount();
});

test('a primary sign-in that fails says so in one line and offers Try again; a retry or success clears it', async () => {
  store.setState({ basicSignIns: {}, basicHarnesses: [agyRow({ login: null })] });
  ctl.authFailure = "AGY: Couldn't sign in: no license on this account; configure gcp.project and try again.";
  const v = await render(h(OtherHarnesses));
  const r = rowOf(v.host, 'agy');
  await click(byText(r, 'Sign in with Google'));
  // one short sentence, without the harness's name; the agent's whole text is on hover
  assert.equal(r.querySelector('[role=alert]')!.textContent, 'No license on this account.');
  assert.match(r.querySelector('[role=alert]')!.getAttribute('title')!, /configure gcp\.project/);
  assert.equal(maybeText(r, 'Sign in with Google'), null);
  assert.equal(maybeText(r, 'Sign in in a terminal'), null, 'no terminal login to fall back on');
  ctl.authFailure = null;
  await click(byText(r, 'Try again'));
  assert.equal(r.querySelector('[role=alert]'), null);
  assert.ok(byText(r, 'Sign in with Google'), 'signed in or not, the next state names the way again');
  await v.unmount();
});

test('while a primary sign-in waits on the browser the row says so with Cancel; signed in, its details switch account', async () => {
  store.setState({ basicSignIns: { agy: 'oauth-personal' }, basicHarnesses: [agyRow()] });
  const v = await render(h(OtherHarnesses));
  const r = rowOf(v.host, 'agy');
  assert.equal(status(v.host, 'agy'), 'Finish signing in in your browser…');
  assert.equal(maybeText(r, 'Sign in with Google'), null);
  calls.length = 0;
  await click(byText(r, 'Cancel'));
  assert.deepEqual(calls, [['cancelSignIn', 'agy']]);
  await v.unmount();
  store.setState({ basicSignIns: {}, basicHarnesses: [agyRow({ state: 'admitted' })] });
  const w = await render(h(OtherHarnesses));
  await open(w.host, 'agy');
  const again = byText(rowOf(w.host, 'agy'), 'Switch account');
  assert.equal(again.className, 'btn-pill ', 'signed in: not the primary action');
  assert.equal(maybeText(rowOf(w.host, 'agy'), 'Sign in with Google'), null);
  assert.equal(maybeText(rowOf(w.host, 'agy'), 'More'), null, 'no other ways while signed in');
  // a failed sign-in with another account says so once and the row stays signed in
  ctl.authFailure = "AGY: Couldn't sign in: denied; try later";
  await click(again);
  assert.equal(rowOf(w.host, 'agy').querySelector('[role=alert]')!.textContent, 'Denied.');
  assert.ok(byText(rowOf(w.host, 'agy'), 'Switch account'), 'still the one action');
  assert.equal(status(w.host, 'agy'), 'Ready');
  ctl.authFailure = null;
  await w.unmount();
});

/** opencode as its probe lists it: its free models run with no login, its one method only connects the user's providers. */
const ocRow = () =>
  harness({
    id: 'opencode',
    label: 'opencode',
    login: true,
    signInOptional: true,
    authMethods: [{ id: 'opencode-login', name: 'Login with opencode' }],
  });

test('a harness whose sign-in is optional reads Ready, never Signed in, and offers Connect a provider with a way to close the terminal', async () => {
  ctl.loginFor = { 'opencode:opencode-login': { command: ['opencode', 'auth', 'login'], title: 'opencode login' } };
  store.setState({ basicSignIns: {}, basicHarnesses: [ocRow()] });
  const v = await render(h(OtherHarnesses));
  await open(v.host, 'opencode');
  const r = rowOf(v.host, 'opencode');
  assert.doesNotMatch(r.textContent!, /Signed in|Switch account/);
  assert.match(r.textContent!, /Free models need no sign-in\./);
  assert.equal(status(v.host, 'opencode'), 'Ready');
  assert.equal(maybeText(r, 'Login with opencode'), null);
  await click(byText(r, 'Connect a provider'));
  assert.equal(r.querySelector('[data-term]')!.textContent, 'opencode auth login');
  calls.length = 0;
  await click(byText(r, 'Close'));
  assert.equal(r.querySelector('[data-term]'), null, 'Close ends the terminal');
  assert.deepEqual(calls, [['recheck', 'opencode']]);
  await v.unmount();
  // the same harness before it is admitted keeps the ordinary sign-in
  store.setState({ basicSignIns: {}, basicHarnesses: [{ ...ocRow(), state: 'signin', reason: 'Sign in to opencode' }] });
  const w = await render(h(OtherHarnesses));
  assert.equal(maybeText(rowOf(w.host, 'opencode'), 'Connect a provider'), null);
  assert.ok(byText(rowOf(w.host, 'opencode'), 'Login with opencode'));
  await w.unmount();
});

test("an optional sign-in with no method the agent names opens the quirks' terminal login", async () => {
  ctl.loginFor = { 'opencode:null': { command: ['opencode', 'auth', 'login'], title: 'opencode login' } };
  store.setState({ basicSignIns: {}, basicHarnesses: [{ ...ocRow(), authMethods: [] }] });
  const v = await render(h(OtherHarnesses));
  await open(v.host, 'opencode');
  const r = rowOf(v.host, 'opencode');
  await click(byText(r, 'Connect a provider'));
  assert.equal(r.querySelector('[data-term]')!.textContent, 'opencode auth login');
  await v.unmount();
});

test("opencode's own page says Free models need no sign-in under Account, with Connect a provider", async () => {
  const options = [
    { value: 'opencode/big-pickle', name: 'OpenCode/Big Pickle' },
    { value: 'opencode/beam-free', name: 'OpenCode/Beam Free' },
  ];
  const catalog = {
    modes: null,
    configOptions: [{ id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'opencode/big-pickle', options }],
  };
  store.setState({ basicSignIns: {}, basicHarnesses: [{ ...ocRow(), catalog }] });
  const v = await render(h(OtherHarnesses, { harnessId: 'opencode' }));
  const page = v.host.querySelector('[data-harness=opencode]') as HTMLElement;
  assert.deepEqual(
    [...page.querySelectorAll('[data-row="Default model"] option')].map((x) => x.textContent),
    ['Big Pickle', 'Beam · Free'],
  );
  assert.match(page.textContent!, /Free models need no sign-in\./);
  assert.ok(byText(page, 'Connect a provider'));
  await v.unmount();
});
