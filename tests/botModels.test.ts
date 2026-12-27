// A bot's model row reads the harness picker's own model list through one door.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';

test('the model row reads the harness picker’s own list', async () => {
  const { useBotModels } = await import('../src/components/bots/useBotModels.ts');
  const { useHarnessModels } = await import('../src/session/harness/select.ts');
  assert.equal(useBotModels, useHarnessModels);
});
