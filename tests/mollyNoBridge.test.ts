// The Bots data helpers with a preload that has no Molly bridge: they stay idle instead of throwing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installNativeStub } from './support/ports/native.ts';
installNativeStub({});
const { loadBots } = await import('../src/components/bots/useMolly.ts');

test('loading without the bridge does nothing', async () => {
  await loadBots();
  assert.ok(true);
});
