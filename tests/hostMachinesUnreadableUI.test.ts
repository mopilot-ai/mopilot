// Settings › Connections › Machines (HostMachines.tsx) with a registry main could not read: it says so, with Retry, not "No machines yet".
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setup, resetCtl, responses, useStore, defaultState, click, button, flush, render } from './support/settings-harness.ts';

await setup();
const { createElement: h } = await import('react');
const { useHostMachines } = await import('../src/lib/hostMachines.ts');
const { HostMachines } = await import('../src/components/pages/settings/HostMachines.tsx');

const ROW = { id: 'ssh:a', name: 'a', status: 'online', note: 'SSH · claude' };
const DAMAGED = { machines: [], resolved: true, registryUnreadable: true };
const reads: unknown[] = [];

beforeEach(() => {
  resetCtl();
  useStore.setState({ ...defaultState(), route: { name: 'settings', section: 'connections' } }, true);
  Object.assign(responses, {
    'host.access': true,
    'host.onAccess': () => () => undefined,
    'host.machines': () => Promise.resolve(reads.shift() ?? { machines: [ROW], resolved: true }),
    'host.onMachines': () => () => undefined,
    'host.onInstallStep': () => () => undefined,
    'host.onPrompt': () => () => undefined,
    'host.onSignin': () => () => undefined,
  });
  reads.length = 0;
});

const restored = (host: Element) => {
  assert.equal(host.querySelectorAll('[data-machine]').length, 1);
  assert.equal(host.querySelector('.config-warning'), null);
  assert.equal(host.querySelector('.machine-empty'), null);
};

test('a registry that cannot be read is said, not called no machines; Retry asks main again', async (t) => {
  reads.push(DAMAGED, DAMAGED);
  const view = await render(h(HostMachines));
  t.after(() => view.unmount());
  await flush();
  const warning = () => view.host.querySelector('.config-warning');
  assert.match(warning()!.textContent!, /Couldn't read the saved machines\./);
  assert.equal(view.host.querySelector('.machine-empty'), null);
  await click(button(warning()!, 'Retry'));
  await flush();
  assert.ok(warning(), 'still damaged');
  await click(button(warning()!, 'Retry'));
  await flush();
  restored(view.host);
});

test('Sign out everywhere says that machines it could not read were left signed in, also after they are read again', async (t) => {
  reads.push(DAMAGED, DAMAGED);
  responses['host.signOutEverywhere'] = () => Promise.resolve([]);
  const view = await render(h(HostMachines));
  t.after(() => view.unmount());
  await flush();
  await click(button(view.host, 'Sign out everywhere'));
  await click(button(view.host, 'Sign out'));
  await flush();
  const said = () => view.host.querySelector('.host-signout-results')!.textContent;
  assert.equal(said(), "Saved machines that couldn't be read were not signed out.");
  await click(button(view.host, 'Retry'));
  await click(button(view.host, 'Retry'));
  await flush();
  restored(view.host);
  assert.equal(said(), "Saved machines that couldn't be read were not signed out.");
});

test('opening the page while another part of the window follows a damaged registry asks main again', async (t) => {
  reads.push(DAMAGED);
  const Follower = () => (useHostMachines(), null);
  const follower = await render(h(Follower));
  t.after(() => follower.unmount());
  await flush();
  const view = await render(h(HostMachines));
  t.after(() => view.unmount());
  await flush();
  restored(view.host);
});
