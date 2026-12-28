// A search hit on a Connections word opens the tab that shows it, so the page lands on the setting and not on the first tab (src/lib/settingsLanding.ts tabOfWord), and the Momo banner's "Open <machine>" opens Control other devices.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tabOfWord } from '../src/lib/settingsLanding.ts';
import { KEYWORDS } from '../src/lib/settingsSearch.ts';
import { connectionsRoute, machineRoute } from '../src/lib/connectionsRoute.ts';

test('each Connections keyword names its tab; a word of another page, or no word, names none', () => {
  assert.equal(tabOfWord('connections', 'SSH'), 'other');
  for (const word of ['Phone', 'iPhone', 'QR code', 'Connect your phone']) assert.equal(tabOfWord('connections', word), 'this-mac');
  assert.equal(tabOfWord('connections', 'Machines'), 'other');
  for (const word of ['Remote Control', 'ChatGPT', 'Control from ChatGPT']) assert.equal(tabOfWord('codex', word), 'advanced');
  assert.equal(tabOfWord('connections', 'Remote hosts'), 'other');
  assert.equal(tabOfWord('connections', 'Control other devices'), 'other');
  assert.equal(tabOfWord('connections', 'Control this Mac'), 'this-mac');
  assert.equal(tabOfWord('connections', 'Allow connections'), 'this-mac');
  assert.equal(tabOfWord('connections', 'GitHub'), undefined);
  assert.equal(tabOfWord('git', 'SSH'), undefined);
  assert.equal(tabOfWord('connections', null), undefined);
});

test('every keyword of the Connections page lands on a tab', () => {
  for (const word of KEYWORDS.connections) assert.ok(tabOfWord('connections', word), word);
  assert.deepEqual(connectionsRoute('other'), { name: 'settings', section: 'connections', tab: 'other' });
});

test('a route to one machine opens Control other devices at it', () => {
  assert.deepEqual(machineRoute('m1'), { name: 'settings', section: 'connections', tab: 'other', machine: 'm1' });
});
