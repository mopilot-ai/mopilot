// A finished turn whose compaction followed its reply, as a chat read back holds it (TurnView): the reply and the divider both show.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render, setStore, turn } from './support/thread-view/fixture.ts';

const { TurnView } = await import('../src/components/thread/view/TurnView.tsx');

test('the reply stays the answer and the divider is drawn under it, with nothing folded', async () => {
  setStore({ chatAutoRoutes: {} });
  const read = turn(
    't1',
    [
      { type: 'agentMessage', id: 'a1', text: 'Here it is' },
      { type: 'contextCompaction', id: 'k1', trigger: 'manual' },
    ],
    { status: 'completed' },
  );
  const v = await render(
    h(TurnView, {
      turn: read,
      cwd: '/w',
      threadId: 'chat',
      ux: 'dots',
      isLast: true,
      live: false,
      readOnly: false,
      questionAnswers: new Map<string, Record<number, string>>(),
      runningCalls: new Set<string>(),
    }),
  );
  const reply = v.$('.assistant-message')!;
  const divider = v.$('.divider-label')!;
  assert.match(reply.innerHTML, /Here it is/);
  assert.match(divider.textContent!, /Context compacted/);
  assert.ok(reply.compareDocumentPosition(divider) & 4, 'the divider follows the reply');
  assert.equal(v.$('.worked-for'), null);
  await v.unmount();
});

test('a task the turn scheduled keeps its card in view after the turn’s work folds', async () => {
  setStore({ chatAutoRoutes: {} });
  const done = turn(
    't2',
    [
      {
        type: 'mcpToolCall',
        id: 'c1',
        server: 'sage_1',
        tool: 'run_scheduled_task',
        status: 'completed',
        arguments: { id: 'weekly-1' },
        result: { content: [{ type: 'text', text: JSON.stringify({ chatId: 'run-chat' }) }] },
      },
      { type: 'agentMessage', id: 'a2', text: 'Scheduled' },
    ],
    { status: 'completed' },
  );
  const v = await render(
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
    }),
  );
  assert.ok(v.$('.sched-call'));
  await v.unmount();
});
