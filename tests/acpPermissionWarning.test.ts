// A basic harness's permission card (src/components/thread/approvals/toolCards.tsx) shows the harness's own one-line warning
// on a risky option (Antigravity's "always allow") above the command, and nothing extra when it sent none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { mockStore, autoMock, render } from './support/thread-kit.ts';

mockStore();
autoMock('src/components/thread/approvals/shared.tsx', 'shared', {
  Card: ({ children }: any) => h('div', { className: 'card' }, children),
});
const { AcpPermission } = await import('../src/components/thread/approvals/toolCards.tsx');

const req = (warning?: string) =>
  ({
    id: 'acpperm-1',
    method: 'acp/permission',
    params: {
      threadId: 't',
      turnId: null,
      toolCall: { toolCallId: 'x', kind: 'execute', title: 'rm -rf build', rawInput: { CommandLine: 'rm -rf build' } },
      options: [{ optionId: 'once', name: 'Allow once', kind: 'allow_once' }],
      ...(warning ? { warning } : {}),
    },
  }) as any;

test('the warning shows on the card as one line, and only when the harness sent one', async () => {
  const warned = await render(h(AcpPermission, { req: req('This lets agy run any command.'), cwd: '/r', agent: 'Antigravity' }));
  assert.equal(warned.$('.approval-cwd')?.textContent, 'This lets agy run any command.');
  await warned.unmount();
  const plain = await render(h(AcpPermission, { req: req(), cwd: '/r', agent: 'Antigravity' }));
  assert.equal(plain.$('.approval-cwd'), null);
  await plain.unmount();
});
