// A usage-limit note left in the chat (src/components/thread/LimitNoteAction.tsx): offers the action only while that
// limit episode is still the latest unresolved one in the chat; older/resolved notes and notes without a chat hide it.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { mockStore, autoMock, stubComponent, render, settle, resetStore } from './support/thread-kit.ts';

const runs: string[] = [];
mockStore({
  limitNoteAction: (chatId: string) => ({ label: `Switch harness (${chatId})`, run: () => runs.push(chatId) }),
  limitNoteExtras: (chatId: string) => (chatId === 'c2' ? [{ label: 'Upgrade', run: () => runs.push('upgrade') }] : []),
});
autoMock('src/components/markdown/Markdown.tsx', 'md', { Markdown: stubComponent('Markdown'), CodeBlock: stubComponent('CodeBlock') });
const { BlockItem } = await import('../src/components/thread/Items.tsx');
const note = { id: 'limit-1', type: 'statusNote', kind: 'limit', text: 'Claude Code limit reached.' } as any;

beforeEach(() => {
  runs.length = 0;
  resetStore({ runtime: {} });
});

test('an active limit note offers the action and runs it; no chat hides it', async () => {
  const v = await render(h(BlockItem, { item: note, cwd: '/r', threadId: 'c1' }));
  const button = v.$('.status-note-action') as HTMLButtonElement;
  assert.equal(button.textContent, 'Switch harness (c1)');
  await settle(() => button.click());
  assert.deepEqual(runs, ['c1']);
  await v.unmount();
  // no chat: only the note
  const bare = await render(h(BlockItem, { item: note, cwd: '/r' }));
  assert.equal(bare.$('.status-note-action'), null);
  await bare.unmount();
});

test('a limit note hides its button once the chat continues or switches, but stays active across synthetic trailing items', async () => {
  resetStore({
    runtime: {
      c1: {
        turns: [{ id: 't1', items: [note, { id: 's1', type: 'agentMessage', text: 'limit', synthetic: true }] }],
      },
    } as any,
  });
  const active = await render(h(BlockItem, { item: note, cwd: '/r', threadId: 'c1' }));
  assert.equal(active.$('.status-note-action')?.textContent, 'Switch harness (c1)');
  await active.unmount();

  resetStore({
    runtime: {
      c1: {
        turns: [
          { id: 't1', items: [note] },
          { id: 't2', items: [{ id: 'sw', type: 'statusNote', kind: 'switch', text: 'Switched' }] },
        ],
      },
    } as any,
  });
  const resolved = await render(h(BlockItem, { item: note, cwd: '/r', threadId: 'c1' }));
  assert.equal(resolved.$('.status-note-action'), null);
  await resolved.unmount();
});

test('a quota note also offers the extra buttons its harness reported, each running its own action', async () => {
  resetStore({ runtime: { c2: { turns: [{ id: 't1', items: [note] }] } } as any });
  const v = await render(h(BlockItem, { item: note, cwd: '/r', threadId: 'c2' }));
  const labels = (v.$$('.status-note-action') as HTMLButtonElement[]).map((b) => b.textContent);
  assert.deepEqual(labels, ['Upgrade', 'Switch harness (c2)']);
  await settle(() => (v.$('.status-note-action') as HTMLButtonElement).click());
  assert.deepEqual(runs, ['upgrade']);
  await v.unmount();
});
