// CM-X54: browser_resize_window's color_scheme emulates prefers-color-scheme on the tab (Emulation.setEmulatedMedia), alone or with a device; the desktop preset and
// the debugger letting go of the tab end it. A real browser host tab over the fake debugger of tests/support/browser-host-kit.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drive, setup, tabOf } from './support/browser-host-kit.ts';

test('CM-X54: resize: color_scheme sets prefers-color-scheme alone or with a device; the desktop preset puts the own scheme back', async (t) => {
  const h = setup(t);
  const tab = tabOf(h);
  const media = () => tab.wc.debugger.calls.filter((c) => c.method === 'Emulation.setEmulatedMedia').map((c) => c.params);
  const metrics = () => tab.wc.debugger.calls.filter((c) => c.method === 'Emulation.setDeviceMetricsOverride').length;
  assert.equal(await drive(t, h.tabs.resize(tab, { color_scheme: 'dark' })), 'Emulating a dark color scheme (prefers-color-scheme).');
  assert.deepEqual(media(), [{ features: [{ name: 'prefers-color-scheme', value: 'dark' }] }]);
  assert.equal(metrics(), 0, 'a scheme alone leaves the size');
  assert.match(
    await drive(t, h.tabs.resize(tab, { preset: 'mobile', color_scheme: 'light' })),
    /^Emulating a mobile device.* Emulating a light color scheme/,
  );
  assert.equal(metrics(), 1);
  assert.match(await drive(t, h.tabs.resize(tab, { preset: 'desktop' })), /^Cleared the device emulation/);
  assert.deepEqual(media().at(-1), { features: [{ name: 'prefers-color-scheme', value: '' }] });
  // a scheme that cannot be set is an error; one that cannot be cleared is not (the size reset applied)
  tab.wc.handlers['Emulation.setEmulatedMedia'] = () => {
    throw new Error('no media');
  };
  await assert.rejects(h.tabs.resize(tab, { color_scheme: 'dark' }), /no media/);
  assert.match(await drive(t, h.tabs.resize(tab, { preset: 'desktop' })), /^Cleared the device emulation/);
});
