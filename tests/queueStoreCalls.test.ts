// The queue tray's reorder and pause as the store hands them to the chat proxy (src/store/send.ts). Data is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callsOf, loadStore } from './support/store-harness.ts';

await loadStore();
const { moveQueued, pauseQueue } = await import('../src/store/send.ts');

test('moving and pausing a queue go to main with what the tray asked', async () => {
  await moveQueued('chat', 'q', null);
  await pauseQueue('chat', true);
  assert.deepEqual(callsOf('proxy.moveQueued'), [['chat', 'q', null]]);
  assert.deepEqual(callsOf('proxy.pauseQueue'), [['chat', true]]);
});
