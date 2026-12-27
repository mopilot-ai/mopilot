// electron/app/smokeMcp.cjs: the release smoke launch's one real MCP connection.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { smokeMcp } = createRequire(import.meta.url)('../electron/app/smokeMcp.cjs');

test('connects over the real SDK and lists the tool', async () => {
  assert.equal(await smokeMcp(), null);
});

test('says why when the connection fails or lists nothing', async () => {
  assert.equal(await smokeMcp({ connect: async () => Promise.reject(new Error('Cannot find module')) }), 'Cannot find module');
  assert.equal(await smokeMcp({ connect: async () => Promise.reject('plain') }), 'plain');
  assert.equal(await smokeMcp({ connect: async () => Promise.reject(undefined) }), 'undefined');
  let closed = 0;
  const client = { listTools: async () => ({ tools: [] }), close: async () => void closed++ };
  assert.equal(await smokeMcp({ connect: async () => client }), 'listed 0 tools');
  assert.equal(closed, 1);
});
