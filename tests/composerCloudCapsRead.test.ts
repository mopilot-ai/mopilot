// A new chat's Enter goes where the picked cloud environment says, also while the agent's capabilities are read again (src/components/composer/useComposerReferences.ts).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { all, fx, mountComposer, reset, settle, store } from './support/composer-setup.ts';

beforeEach(() => reset());
const env = { id: 'env', label: 'My env' };

/** A new chat with a cloud environment picked and the agent's cloud answer `first`, then `meanwhile` before Enter. */
async function enterAfter(meanwhile: () => void, first: 'native' | 'none' = 'native') {
  fx.caps.cloud = first;
  store.set({ newChatCloudEnv: env, drafts: { home: { text: 'Fix the build', attachments: [], goal: false } } });
  const m = await mountComposer();
  try {
    await settle();
    meanwhile();
    await m.rerender();
    await m.key('Enter');
    await settle();
    return { cloud: all('cloudExec').length, local: all('send').length, text: m.text };
  } finally {
    await m.unmount();
  }
}

test("Enter while the same agent's capabilities are read again starts the cloud task, not a chat on this Mac", async () => {
  const sent = await enterAfter(() => ((fx.capsLoaded = false), (fx.caps.cloud = 'none')));
  assert.deepEqual(sent, { cloud: 1, local: 0, text: '' });
  assert.equal(all('cloudExec')[0][1], env.id);
});

test('another agent has no answer yet and no cloud: Enter starts it on this Mac', async () => {
  const sent = await enterAfter(() => ((fx.capsLoaded = false), (fx.caps.cloud = 'none'), store.set({ newHarness: 'claude' })));
  assert.deepEqual(sent, { cloud: 0, local: 1, text: '' });
});

test('an agent that was never read has no cloud to start in', async () => {
  fx.capsLoaded = false;
  const sent = await enterAfter(() => {}, 'none');
  assert.deepEqual(sent, { cloud: 0, local: 1, text: '' });
});

test('an agent whose answer is no cloud starts on this Mac even with an environment left picked', async () => {
  const sent = await enterAfter(() => (fx.caps.cloud = 'none'));
  assert.deepEqual(sent, { cloud: 0, local: 1, text: '' });
});
