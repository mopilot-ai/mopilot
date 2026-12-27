// Connections is MoPilot's own connections only: signed out it keeps the way in, Add allows connections first, and Codex's Remote Control lives on Codex's page.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup,
  resetCtl,
  responses,
  calls,
  useStore,
  defaultState,
  render,
  toggle,
  click,
  button,
  buttons,
  text,
  flush,
} from './support/settings-harness.ts';

await setup();
const mocks = (globalThis as any).__settingsMocks;
const url = (path: string) => new URL(`../src/${path}`, import.meta.url).href;
delete mocks[url('components/pages/settings/RemoteControl.tsx')];
let usable = true;
mocks[url('store/chats.ts')].codexUsable = () => usable;
const computerSets: boolean[] = [];
const off = { status: 'disabled', environmentId: null, error: null };
let codexNow: any = off;
mocks[url('harness/adapters/codexApi.ts')] = {
  codexApi: {
    remoteControlRead: async () => codexNow,
    remoteControlClients: async () => [{ clientId: 'c1', name: 'Pixel', platform: 'android', lastSeenAt: null }],
    remoteControlSet: async (on: boolean) => {
      computerSets.push(on);
      return { ...off, status: on ? 'connecting' : 'disabled' };
    },
  },
};
const { closeConnectPhone, isConnectPhoneOpen } = await import('../src/lib/phoneEntry.ts');
const { CodexRemoteControlGroup } = await import('../src/components/pages/settings/RemoteControl.tsx');
const { createElement: h } = await import('react');
const { Settings } = await import('../src/components/pages/Settings.tsx');

beforeEach(() => {
  resetCtl();
  computerSets.length = 0;
  codexNow = off;
  usable = true;
  useStore.setState({ ...defaultState(), route: { name: 'settings', section: 'connections' } }, true);
  responses['remoteSettings.cancel'] = true;
});

const phoneState = (o: object = {}) => ({ visible: true, signedIn: true, enabled: true, running: true, pairing: null, devices: [], ...o });
const setEnabledCalls = () => calls.filter(([name]) => name === 'remoteSettings.setEnabled').map((c) => c[1]);
async function page(t: any) {
  const view = await render(h(Settings, { section: 'connections' }));
  t.after(() => view.unmount());
  await flush(50);
  return view;
}

test('Connections says nothing of ChatGPT, linked or not, and Allow connections leaves that link alone', async (t) => {
  codexNow = { status: 'connected', environmentId: 'env', error: null };
  let enabled = true;
  responses['remoteSettings.state'] = () => phoneState({ enabled, running: enabled });
  responses['remoteSettings.setEnabled'] = (on: boolean) => ((enabled = on), true);
  const view = await page(t);
  assert.doesNotMatch(text(view.host), /ChatGPT|Allow this computer to be controlled|Pixel/);
  await toggle(view.host, 'Allow connections');
  await click(button(view.host.querySelector('[role=alertdialog]')!, 'Turn off'));
  await flush(50);
  assert.deepEqual([setEnabledCalls(), computerSets], [[false], []]);
});

test('signed out: one row, Connect, which opens the dialog that signs in; no switch', async (t) => {
  responses['remoteSettings.state'] = phoneState({ signedIn: false, enabled: false, running: false });
  const view = await page(t);
  assert.match(text(view.host), /Connect your phoneSign in to MoPilot and scan a code\. Works with every agent\./);
  assert.equal(view.host.querySelector('[role=switch]'), null);
  assert.equal(buttons(view.host, 'Add').length, 0);
  await click(button(view.host, 'Connect'));
  assert.equal(isConnectPhoneOpen(), true);
  closeConnectPhone();
});

test('signed in with connections off, Add allows them and opens the pairing dialog', async (t) => {
  let enabled = false;
  responses['remoteSettings.state'] = () => phoneState({ enabled, running: enabled });
  responses['remoteSettings.setEnabled'] = (on: boolean) => ((enabled = on), true);
  const view = await page(t);
  await click(button(view.host, 'Add'));
  await flush(50);
  assert.deepEqual(setEnabledCalls(), [true]);
  assert.equal(isConnectPhoneOpen(), true);
  closeConnectPhone();
});

test('Add with a refused change does not open the pairing dialog; the refusal is the one thing shown', async (t) => {
  responses['remoteSettings.state'] = () => phoneState({ enabled: false, running: false });
  responses['remoteSettings.setEnabled'] = () => Promise.reject(new Error('Could not turn phones on'));
  const view = await page(t);
  await click(button(view.host, 'Add'));
  await flush(50);
  assert.equal(isConnectPhoneOpen(), false);
  assert.match(text(view.host), /Could not turn phones on/);
});

test('Codex’s own group: the switch, its devices and Add, titled Control from ChatGPT', async (t) => {
  codexNow = { status: 'connected', environmentId: 'env', error: null };
  const view = await render(h(CodexRemoteControlGroup));
  t.after(() => view.unmount());
  await flush(50);
  assert.equal(text(view.host.querySelector('.settings-group-title')), 'Control from ChatGPT');
  assert.match(text(view.host), /Allow this computer to be controlled/);
  assert.match(text(view.host), /Pixel/);
  assert.ok(button(view.host, 'Add'));
  await toggle(view.host, 'Allow this computer to be controlled');
  assert.deepEqual(computerSets, [false]);
});

test('where Codex is not usable there is no group', async (t) => {
  usable = false;
  const view = await render(h(CodexRemoteControlGroup));
  t.after(() => view.unmount());
  assert.equal(text(view.host), '');
});
