// hostBatch.cjs: a step that fails ends the batch with the page view and the lines about what the earlier steps broke, as a batch that ends well gives them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { batchHandler } = require('../electron/capabilities/browser/hostBatch.cjs');

test('a failed step adds the page view and the after-lines of the tab the earlier steps touched', async () => {
  const seen: any[] = [];
  const tab = { id: 't' };
  const run = batchHandler({
    toolOf: (name: string) =>
      name === 'browser_ok' ? async (_a: any, ctx: any) => ((ctx.touched = tab), 'done') : async () => Promise.reject(new Error('Boom')),
    specs: { browser_ok: { inputSchema: {} }, browser_bad: { inputSchema: {} } },
    live: () => undefined,
    notes: {
      view: async () => '<page_tree>x</page_tree>',
      after: (ctx: any) => (seen.push(ctx.touched), [{ type: 'text', text: 'This page asks for a sign-in.' }]),
    },
    state: () => 'STATE',
  });
  const ctx: any = { chatId: 'c' };
  await assert.rejects(run({ actions: [{ name: 'ok' }, { name: 'bad' }] }, ctx), (e: any) => {
    assert.equal(e.code, 'batch_failed');
    assert.match(e.message, /2\. browser_bad failed: Boom[\s\S]*<page_tree>x<\/page_tree>\nThis page asks for a sign-in\.\nSTATE/);
    return true;
  });
  assert.deepEqual(seen, [tab]);
});
