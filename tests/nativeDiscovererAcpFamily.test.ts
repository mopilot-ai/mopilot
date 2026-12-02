// An ACP agent's native family (`acp:opencode`) is named in the discoverer's notes by the label its adapter gives, else by its id: never by the claude/codex table.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNativeDiscoverer } from '../host/src/native/discoverer.mjs';
import { createNativeIndex } from '../host/src/nativeIndex.mjs';

const said = async (family: `acp:${string}`, label?: string) => {
  const cap = {
    family,
    ...(label ? { label } : {}),
    list: async () => Promise.reject(new Error('x')),
    titles: async () => new Map(),
    live: async () => null,
  };
  const d = createNativeDiscoverer({ cap, index: createNativeIndex({}), inRoots: async () => true });
  await d.scan();
  return d.notes()[0]!.words;
};

test('an ACP family is named by its adapter label, else by its id', async () => {
  assert.equal(await said('acp:opencode', 'opencode'), 'opencode sessions on this machine could not be read.');
  assert.equal(await said('acp:antigravity'), 'antigravity sessions on this machine could not be read.');
});
