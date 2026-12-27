// Settings → Browser → General: where web links and local sites open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, responses, resetCtl, defaultState, useStore, render, text, row, pick, lastPrefs } from './support/settings-harness.ts';

// off a Mac: the modifier is Ctrl (settings-browser.test.ts draws the Mac's)
await setup({ isMac: false });
const { createElement: h } = await import('react');
const { Settings } = await import('../src/components/pages/Settings.tsx');

test('each kind of link has its own destination; the modified click is said to open the other one', async () => {
  resetCtl();
  useStore.setState(defaultState(), true);
  responses['browserUse.state'] = { file: 'browser/config.toml', error: 'missing' };
  responses['availability.chromeLinks'] = [];
  responses['availability.onChromeLinksChanged'] = () => () => {};
  const { host } = await render(h(Settings, { section: 'browser' }));
  assert.match(text(row(host, 'Open web links in')), /Ctrl-click opens the other one/);
  await pick(row(host, 'Open web links in'), 'Default browser');
  assert.deepEqual(lastPrefs(), { webLinkDestination: 'default' });
  await pick(row(host, 'Open local sites in'), 'Default browser');
  assert.deepEqual(lastPrefs(), { localUrlDestination: 'default' });
  useStore.setState({ prefs: { ...useStore.getState().prefs, webLinkDestination: 'default' } });
  const again = await render(h(Settings, { section: 'browser' }));
  assert.match(text(row(again.host, 'Open web links in')), /Default browser/);
});
