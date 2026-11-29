// A chat's reported spend: only main's snapshot carries it (an ACP agent's usage_update cost), none before one arrives or when the agent sent none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h, act } from 'react';
import { fakeStore, render } from './support/shell-panels-kit.ts';
import { mockContextModules, ownerOf, snapshotOf } from './support/context-kit.ts';

const store = fakeStore({ runtime: {}, segments: {} });
const ctx = mockContextModules(store);
const { useChatContextState } = await import('../src/session/useChatContext.ts');
const { resetContextSnapshots } = await import('../src/session/useContextSnapshot.ts');

const seen: unknown[] = [];
function Probe({ id }: { id: string }) {
  seen.push(useChatContextState(id, 'test the reported cost').cost);
  return null;
}

test("an ACP chat's cost is what main's snapshot says the agent reported, and null without one", async () => {
  resetContextSnapshots();
  const owner = ownerOf('chat', 'acp:kimi', 'acp:kimi:s1');
  store.set({ runtime: { chat: { turns: [] } }, segments: { chat: [{ harness: 'acp:kimi', nativeId: 'acp:kimi:s1' }] } });
  ctx.answer = async () => snapshotOf(owner, { used: 10, window: 100 });
  const r = await render(h(Probe, { id: 'chat' }));
  await act(async () => {});
  // the snapshot names no cost: none is shown, never a zero
  assert.equal(seen.at(-1), null);
  await act(async () =>
    ctx.push!({
      chatId: 'chat',
      snapshot: { ...snapshotOf(owner, { used: 12, window: 100 }), at: 2000, cost: { amount: 0.42, currency: 'USD' } },
    }),
  );
  assert.deepEqual(seen.at(-1), { amount: 0.42, currency: 'USD' });
  await r.unmount();
});
