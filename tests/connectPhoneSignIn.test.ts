// Connect your phone while signed out: signing in from the dialog, the wait on the browser with its Cancel, and the code that follows by itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, responses, resetCtl, ctl, render, click, text, button, flush, calls } from './support/settings-harness.ts';
await setup();
const { createElement: h } = await import('react');
const { ConnectPhoneDialog } = await import('../src/components/pages/settings/ConnectPhone.tsx');
const { openConnectPhone, closeConnectPhone } = await import('../src/lib/phoneEntry.ts');
await import('../src/lib/native/remoteSettings.ts');

const base = {
  visible: true,
  signedIn: true,
  account: 'ann@example.com',
  enabled: true,
  running: true,
  locked: false,
  pairing: null,
  devices: [] as any[],
};
const count = (name: string) => calls.filter((c) => c[0] === name).length;

async function dialog(state: () => any) {
  responses['remoteSettings.state'] = state;
  responses['remoteSettings.cancel'] ??= true;
  const v = await render(h(ConnectPhoneDialog));
  openConnectPhone();
  await flush(50);
  return v;
}
test.beforeEach(() => resetCtl());
test.afterEach(() => closeConnectPhone());

test('signed out it offers sign-in; connecting is the consent, so the code follows with no second click (#5320)', async () => {
  let state: any = { ...base, signedIn: false, account: null, enabled: false, running: false };
  const v = await dialog(() => state);
  responses['mopilot.signIn'] = () => {
    state = { ...state, signedIn: true };
    return { ok: true };
  };
  responses['remoteSettings.setEnabled'] = (on: boolean) => {
    state = { ...state, enabled: on, running: on };
    return true;
  };
  responses['remoteSettings.begin'] = () => {
    state = { ...state, pairing: { state: 'waiting', qr: 'q' } };
    return state.pairing;
  };
  assert.equal(count('remoteSettings.setEnabled'), 0, 'nothing is switched on before anyone is signed in');
  await click(button(v.host, 'Sign in to MoPilot'));
  await flush(1100);
  assert.deepEqual(
    calls.filter((c) => c[0] === 'remoteSettings.setEnabled'),
    [['remoteSettings.setEnabled', true]],
  );
  await flush(1100);
  assert.equal(count('remoteSettings.begin'), 1);
  assert.match(text(v.host), /Only connect devices you own/);
  assert.equal(
    [...v.host.querySelectorAll('button')].some((b) => /Allow & show code|Later/.test(b.textContent ?? '')),
    false,
    'no separate consent step',
  );
  await v.unmount();
  closeConnectPhone();

  responses['mopilot.signIn'] = () => ({ ok: false, error: 'The browser was closed' });
  const refused = await dialog(() => ({ ...base, signedIn: false, enabled: false, running: false }));
  await click(button(refused.host, 'Sign in to MoPilot'));
  assert.match(text(refused.host), /The browser was closed/);
  await refused.unmount();
  closeConnectPhone();

  // a Mac that cannot be switched on says why and tries again on Try again
  resetCtl();
  let tries = 0;
  responses['remoteSettings.setEnabled'] = () => {
    if (++tries === 1) throw new Error('Settings are locked');
    return true;
  };
  const failing = await dialog(() => ({ ...base, enabled: false, running: false }));
  await flush(50);
  assert.match(text(failing.host), /Settings are locked/);
  assert.equal(tries, 1, 'one try, not a loop');
  await click(button(failing.host, 'Try again'));
  assert.equal(tries, 2);
  await failing.unmount();
});

test('a sign-in under way says so with Cancel; cancelling is no error, and closing the dialog ends it', async () => {
  let finish: (v: unknown) => void = () => undefined;
  responses['mopilot.signIn'] = () => new Promise((r) => (finish = r));
  responses['mopilot.cancelSignIn'] = () => finish({ ok: false, error: 'Cancelled.' });
  ctl.mopilot = { signedIn: false, signingIn: false };
  const v = await dialog(() => ({ ...base, signedIn: false, account: null, enabled: false, running: false }));
  await click(button(v.host, 'Sign in to MoPilot'));
  ctl.mopilot = { signedIn: false, signingIn: true };
  await flush(1100);
  assert.match(text(v.host), /Finish in your browser…/);
  await click(button(v.host, 'Cancel'));
  ctl.mopilot = { signedIn: false, signingIn: false };
  await flush(1100);
  assert.equal(count('mopilot.cancelSignIn'), 1);
  assert.equal(v.host.querySelector('[role=alert]'), null);
  // pressed again, then the dialog is closed with the browser still open
  await click(button(v.host, 'Sign in to MoPilot'));
  await v.unmount();
  assert.equal(count('mopilot.cancelSignIn'), 2);
});

test('a sign-in that already ended is not cancelled by closing the dialog', async () => {
  responses['mopilot.signIn'] = { ok: true };
  const v = await dialog(() => ({ ...base, signedIn: false, account: null, enabled: false, running: false }));
  await click(button(v.host, 'Sign in to MoPilot'));
  await flush(50);
  await v.unmount();
  assert.equal(count('mopilot.cancelSignIn'), 0);
});
