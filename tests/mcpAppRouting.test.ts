// A call with an MCP App is a block of its own in its turn, keeps its card when the work folds, and a turn without one reads as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render, setStore, turn } from './support/thread-view/fixture.ts';
import { callSig } from '../shared/mcpApps.mjs';

const { resetChatCards } = await import('../src/store/mcpApps.ts');
const { buildBlocks } = await import('../src/components/thread/items/stepModel.ts');
const { TurnView } = await import('../src/components/thread/view/TurnView.tsx');

const call = (id: string, extra: object = {}) => ({
  type: 'mcpToolCall',
  id,
  server: 'demo',
  tool: 'show_board',
  status: 'completed',
  arguments: {},
  result: { content: [] },
  ...extra,
});

test('such a call is its own block between its neighbours', () => {
  const items = [call('a'), call('b'), call('c')] as any;
  assert.deepEqual(
    buildBlocks(items).map((b) => b.kind),
    ['steps'],
  );
  assert.deepEqual(
    buildBlocks(items, new Set(), new Set(['b'])).map((b) => b.kind),
    ['steps', 'block', 'steps'],
  );
});

test('the card stays under its row when the turn folds into Worked for, and no card changes nothing', async () => {
  const done = turn('t1', [call('a'), call('b', { tool: 'other' }), { type: 'agentMessage', id: 'm', text: 'The board is above.' }], {
    status: 'completed',
  });
  const view = () =>
    h(TurnView, {
      turn: done,
      cwd: '/w',
      threadId: 'chat',
      ux: 'dots',
      isLast: true,
      live: false,
      readOnly: false,
      questionAnswers: new Map<string, Record<number, string>>(),
      runningCalls: new Set<string>(),
    });
  setStore({});
  resetChatCards();
  const bridge = (globalThis as any).window;
  const before = await render(view());
  assert.equal(before.$('[data-mcp-app]'), null);
  await before.unmount();
  resetChatCards();
  const { native } = await import('../src/lib/native.ts');
  (native as any).mcpApps = {
    list: async () => [{ turnId: 't1', callId: 'a', sig: callSig(call('a')), server: 'demo' }],
    onChanged: () => () => {},
    open: () => new Promise(() => {}),
  };
  const after = await render(view());
  await new Promise((go) => setTimeout(go, 10));
  await after.rerender(view());
  assert.ok(bridge);
  assert.ok(after.$('[data-mcp-app]'), 'folded work still shows the card');
  assert.match(after.$('[data-mcp-app]')?.textContent ?? '', /From demo/);
  await after.unmount();
});

test('a running turn keeps the same routing, beside other blocks', async () => {
  const running = turn('t9', [call('a'), { type: 'contextCompaction', id: 'cc' }, call('b', { tool: 'other' })], { status: 'inProgress' });
  setStore({});
  const v = await render(
    h(TurnView, {
      turn: running,
      cwd: '/w',
      threadId: 'chat2',
      ux: 'dots',
      isLast: true,
      live: true,
      readOnly: false,
      questionAnswers: new Map<string, Record<number, string>>(),
      runningCalls: new Set<string>(),
    }),
  );
  assert.ok(v.$('.compaction-divider'));
  await v.unmount();
});
