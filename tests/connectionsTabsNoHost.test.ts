// Settings › Connections where Host does not exist: Control other devices holds the SSH hosts alone, with Open terminal and Add.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, resetCtl, responses, useStore, defaultState, render, text, flush } from './support/settings-harness.ts';

await setup();
const { createElement: h } = await import('react');
const { Settings } = await import('../src/components/pages/Settings.tsx');

test('without Host, Control other devices is the SSH hosts alone: Open terminal and Add', async (t) => {
  resetCtl();
  Object.assign(responses, {
    'host.access': false,
    'host.onAccess': () => () => undefined,
    'remoteSettings.state': { visible: true, signedIn: true, enabled: false, running: false, pairing: null, devices: [] },
  });
  const base = defaultState();
  useStore.setState(
    { ...base, prefs: { ...base.prefs, sshHosts: ['me@box'] }, route: { name: 'settings', section: 'connections', tab: 'other' } },
    true,
  );
  const view = await render(h(Settings, { section: 'connections' }));
  t.after(() => view.unmount());
  await flush(3);
  const tabs = [...view.host.querySelectorAll('[role=tab]')].map(
    (x) => `${text(x)}${x.getAttribute('aria-selected') === 'true' ? '*' : ''}`,
  );
  assert.deepEqual(tabs, ['Control this Mac', 'Control other devices*']);
  assert.ok([...view.host.querySelectorAll('.settings-group-title')].some((x) => text(x) === 'SSH hosts'));
  const labels = [...view.host.querySelectorAll('button')].map((b) => text(b));
  assert.ok(labels.includes('Open terminal'));
  assert.ok(labels.includes('Add'));
  assert.ok(!labels.includes('Set up'));
});
