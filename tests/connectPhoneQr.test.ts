// The pairing QR's own controls (PairingQr.tsx, #5576 row 6): Refresh withdraws the code on show and makes a new one; the fullscreen view fills the window, and Escape or a click leaves it without closing the dialog under it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, responses, resetCtl, render, click, button, flush, calls, act } from './support/settings-harness.ts';
import { waitFor } from './support/waitFor.ts';

await setup();
const { createElement: h } = await import('react');
const { ConnectPhoneDialog } = await import('../src/components/pages/settings/ConnectPhone.tsx');
const { openConnectPhone, closeConnectPhone, isConnectPhoneOpen } = await import('../src/lib/phoneEntry.ts');
await import('../src/lib/native/remoteSettings.ts');

const base = { visible: true, signedIn: true, account: '', enabled: true, running: true, locked: false, pairing: null, devices: [] };
const full = () => document.body.querySelector('.qr-full');
const names = () => calls.map((c) => c[0]).filter((n) => n === 'remoteSettings.begin' || n === 'remoteSettings.cancel');

test('Refresh withdraws the code and makes a new one; the full view closes on Escape or a click and leaves the dialog open', async (t) => {
  resetCtl();
  let made = 0;
  let state: Record<string, unknown> = base;
  responses['remoteSettings.state'] = () => state;
  responses['remoteSettings.begin'] = () => {
    state = { ...base, pairing: { state: 'waiting', qr: `payload ${++made}` } };
    return true;
  };
  responses['remoteSettings.cancel'] = () => {
    state = base;
    return Promise.resolve(true);
  };
  const view = await render(h(ConnectPhoneDialog));
  t.after(async () => {
    closeConnectPhone();
    await view.unmount();
  });
  await act(async () => openConnectPhone());
  await waitFor(() => view.host.querySelector('img[alt="Pairing QR code"]'), 'the code');
  await click(button(view.host, 'Refresh'));
  await flush(100);
  assert.equal(made, 2);
  assert.deepEqual(names(), ['remoteSettings.begin', 'remoteSettings.cancel', 'remoteSettings.begin']);
  await waitFor(() => view.host.querySelector('img[alt="Pairing QR code"]'), 'the new code');

  const opener = button(view.host, 'Show QR code fullscreen') as HTMLButtonElement;
  opener.focus();
  await click(opener);
  assert.ok(full()?.querySelector('img'));
  assert.equal(document.activeElement?.getAttribute('aria-label'), 'Close fullscreen QR code');
  const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  await act(async () => void window.dispatchEvent(tab));
  assert.equal(tab.defaultPrevented, true);
  await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' })));
  assert.ok(full(), 'other keys leave it');
  await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true })));
  assert.ok(full(), 'an input method keeps its Escape');
  await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  assert.equal(full(), null);
  assert.equal(document.activeElement, opener, 'the keyboard goes back');
  assert.equal(isConnectPhoneOpen(), true, 'only the full view closed');
  await click(button(view.host, 'Show QR code fullscreen'));
  await click(full() as HTMLElement);
  assert.equal(full(), null);
  assert.equal(isConnectPhoneOpen(), true);
});

test('Refresh pressed twice makes one code; a phone that scanned meanwhile is not declined; the full view survives a renewal', async (t) => {
  resetCtl();
  let state: Record<string, unknown> = { ...base, pairing: { state: 'waiting', qr: 'one' } };
  let release: () => void = () => undefined;
  responses['remoteSettings.state'] = () => state;
  responses['remoteSettings.cancel'] = () => Promise.resolve(true);
  responses['remoteSettings.begin'] = () => new Promise<boolean>((resolve) => (release = () => resolve(true)));
  const view = await render(h(ConnectPhoneDialog));
  t.after(async () => {
    closeConnectPhone();
    await view.unmount();
  });
  await act(async () => openConnectPhone());
  await waitFor(() => view.host.querySelector('img[alt="Pairing QR code"]'), 'the code');
  await click(button(view.host, 'Refresh'));
  await flush(50);
  const busy = button(view.host, 'Refreshing…') as HTMLButtonElement;
  assert.equal(busy.disabled, true);
  assert.deepEqual(names(), ['remoteSettings.cancel', 'remoteSettings.begin']);
  await act(async () => release());
  await flush(50);
  await click(button(view.host, 'Show QR code fullscreen'));
  // the code lapses and the next one comes: the full view is back with it
  state = { ...base, pairing: { state: 'waiting', qr: null } };
  await flush(1100);
  state = { ...base, pairing: { state: 'waiting', qr: 'two' } };
  await waitFor(() => full()?.querySelector('img'), 'the full view with the new code');
  await click(full() as HTMLElement);
  // a scan lands during Refresh: the code on show is still up here, and main says there is none to withdraw
  calls.length = 0;
  responses['remoteSettings.cancel'] = (onlyWaiting?: boolean) => {
    if (!onlyWaiting) return Promise.resolve(true);
    state = { ...base, pairing: { state: 'confirming', device: 'iPhone', safetyNumber: '12345678901234567890' } };
    return Promise.resolve(false);
  };
  await click(button(view.host, 'Refresh'));
  await flush(50);
  assert.deepEqual(names(), ['remoteSettings.cancel'], 'no new code over the phone that scanned');
  assert.deepEqual(
    calls.find((c) => c[0] === 'remoteSettings.cancel'),
    ['remoteSettings.cancel', true],
  );
  await waitFor(() => button(view.host, 'Decline'), 'its prompt');
});

test('a dialog closed while a Refresh is under way says nothing more', async () => {
  resetCtl();
  let release: (v: boolean) => void = () => undefined;
  responses['remoteSettings.state'] = () => ({ ...base, pairing: { state: 'waiting', qr: 'one' } });
  responses['remoteSettings.cancel'] = (onlyWaiting?: boolean) =>
    onlyWaiting ? new Promise<boolean>((resolve) => (release = resolve)) : Promise.resolve(true);
  const view = await render(h(ConnectPhoneDialog));
  await act(async () => openConnectPhone());
  await waitFor(() => view.host.querySelector('img[alt="Pairing QR code"]'), 'the code');
  await click(button(view.host, 'Refresh'));
  await act(async () => closeConnectPhone());
  await act(async () => release(false));
  await flush(50);
  assert.equal(isConnectPhoneOpen(), false);
  await view.unmount();
});
