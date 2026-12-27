// The switch divider of a switch that lowered Full access (src/components/thread/items/BlockItems.tsx): the words are in its text, and one action, "Allow Full access", raises this chat now; it stands only where src/session/raiseAccess.ts offersFullAccess says so, and a refusal leaves it in place.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { mockStore, autoMock, stubComponent, render, settle, resetStore, moduleCalls, callsTo, impl } from './support/thread-kit.ts';

mockStore();
autoMock('src/components/markdown/Markdown.tsx', 'md', { Markdown: stubComponent('Markdown'), CodeBlock: stubComponent('CodeBlock') });
let row: string | null = 'auto-review';
let offered = true;
const asked: unknown[][] = [];
autoMock('src/session/switchAccess.ts', 'access', { useChatStandingRow: () => row });
autoMock('src/session/raiseAccess.ts', 'raise', { offersFullAccess: (...a: unknown[]) => (asked.push(a), offered) });
const { BlockItem } = await import('../src/components/thread/Items.tsx');
const { switchDividerNote } = await import('../src/session/harness/switchDivider.ts');

const SEGMENTS = [{ handoff: null }, { handoff: { lowered: { from: 'full-access', to: 'auto-review' } } }];
beforeEach(() => {
  resetStore({ segments: { c1: SEGMENTS } });
  moduleCalls.length = 0;
  asked.length = 0;
  row = 'auto-review';
  offered = true;
  for (const k of Object.keys(impl)) delete impl[k];
});

// the note as the chat's read makes it
const note = (extra: any = {}) => ({
  ...switchDividerNote(1, 'Claude Code → Codex', { text: 'H', lowered: { from: 'full-access', to: 'auto-review' } }),
  ...extra,
});

test('the divider says what was lowered and offers to raise the chat; the action raises it, and goes once the chat is on Full access', async () => {
  impl['raise:allowFullAccess'] = async () => true;
  const v = await render(h(BlockItem, { item: note(), cwd: '/r', threadId: 'c1' }));
  // two lines: the switch, then what it lowered beside its action
  assert.equal(v.$('.switch-divider-words')!.textContent, 'Claude Code → Codex');
  assert.equal(v.$('.switch-divider-lowered span')!.textContent, 'Full access lowered to Approve for me');
  assert.ok(v.$('.switch-divider-lowered .switch-divider-allow'));
  // the offer is judged on this divider, the chat's segments and the row it stands on
  assert.deepEqual(asked.at(-1), [{ id: 'switch-1', lowered: { from: 'full-access', to: 'auto-review' } }, SEGMENTS, 'auto-review']);
  const action = v.$('.switch-divider-allow')!;
  assert.equal(action.textContent, 'Allow Full access');
  await settle(() => (action as HTMLButtonElement).click());
  assert.deepEqual(callsTo('raise:allowFullAccess'), [['c1']]);
  // the chat is on Full access now: the offer is gone
  offered = false;
  row = 'full-access';
  await v.rerender(h(BlockItem, { item: note(), cwd: '/r', threadId: 'c1' }));
  assert.ok(!v.$('.switch-divider-allow'));
  await v.unmount();
});

test('a refused raise keeps the action in place and pressable again; no offer, no lowered record and no chat show none', async () => {
  impl['raise:allowFullAccess'] = async () => false;
  const v = await render(h(BlockItem, { item: note(), cwd: '/r', threadId: 'c1' }));
  await settle(() => (v.$('.switch-divider-allow') as HTMLButtonElement).click());
  const again = v.$('.switch-divider-allow') as HTMLButtonElement;
  assert.ok(again);
  assert.equal(again.disabled, false);
  offered = false;
  await v.rerender(h(BlockItem, { item: note(), cwd: '/r', threadId: 'c1' }));
  assert.ok(!v.$('.switch-divider-allow'), 'an earlier divider, or access changed by hand: nothing to allow');
  offered = true;
  await v.rerender(h(BlockItem, { item: note({ lowered: undefined }), cwd: '/r', threadId: 'c1' }));
  assert.ok(!v.$('.switch-divider-allow'));
  await v.rerender(h(BlockItem, { item: note(), cwd: '/r' }));
  assert.ok(!v.$('.switch-divider-allow'));
  await v.unmount();
});

test('a divider with no head shows its whole text and no second line', async () => {
  const v = await render(h(BlockItem, { item: note({ head: undefined }), cwd: '/r', threadId: 'c1' }));
  assert.equal(v.$('.switch-divider-words')!.textContent, 'Claude Code → Codex · Full access lowered to Approve for me');
  assert.ok(!v.$('.switch-divider-lowered'));
  await v.unmount();
});

test('a note that is not a switch divider shows no action', async () => {
  const v = await render(h(BlockItem, { item: note({ kind: 'model', lowered: undefined }), cwd: '/r', threadId: 'c1' }));
  assert.ok(!v.$('.switch-divider-allow'));
  await v.unmount();
});
