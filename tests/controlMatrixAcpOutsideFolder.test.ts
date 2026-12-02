// A basic harness's request to reach a folder outside the chat's (opencode's external_directory: { command, directories,
// patterns }) says which folder in the card's sentence and shows no raw JSON, as Claude Code's and Codex's cards never do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { mockStore, autoMock, render } from './support/thread-kit.ts';

mockStore();
autoMock('src/components/thread/approvals/shared.tsx', 'shared', {
  NO_SOURCE: 'The agent',
  Card: ({ children, message }: any) => h('div', { className: 'card', 'data-message': message }, children),
});
const { AcpPermission, outsideFolders } = await import('../src/components/thread/approvals/toolCards.tsx');

const req = (rawInput: unknown, title: string | null = 'cat /Users/admin/a.mjs') =>
  ({
    id: 'acpperm-2',
    method: 'acp/permission',
    params: {
      threadId: 't',
      turnId: null,
      toolCall: { toolCallId: 'x', kind: 'other', title: title ?? undefined, rawInput },
      options: [{ optionId: 'once', name: 'Allow once', kind: 'allow_once' }],
    },
  }) as any;

test('CM-G10: outsideFolders reads the folders of an external-directory request and nothing else', () => {
  assert.deepEqual(outsideFolders({ directories: ['/Users/admin', 3, ''], patterns: ['/Users/admin/*'] }), ['/Users/admin']);
  assert.deepEqual(outsideFolders({ filepath: '/Users/admin/a.mjs', parentDir: '/Users/admin' }), ['/Users/admin']);
  assert.deepEqual(outsideFolders({ parentDir: '/Users/admin' }), []);
  assert.deepEqual(outsideFolders({ directories: ['/x'] }), []);
  assert.deepEqual(outsideFolders({ patterns: [] }), []);
  assert.deepEqual(outsideFolders(null), []);
  assert.deepEqual(outsideFolders('cat'), []);
});

test('CM-G10: the card names the folder and shows no JSON; a request without folders keeps its input', async () => {
  const raw = { command: 'cat /Users/admin/a.mjs', directories: ['/Users/admin'], patterns: ['/Users/admin/*'] };
  const r = await render(h(AcpPermission, { req: req(raw), cwd: '/r', agent: 'opencode' }));
  assert.equal(r.$('.card')?.getAttribute('data-message'), 'Allow opencode to use files in /Users/admin?');
  assert.equal(r.$('.approval-cmd'), null);
  await r.unmount();
  const other = await render(h(AcpPermission, { req: req({ query: 'x' }), cwd: '/r', agent: 'opencode' }));
  assert.equal(other.$('.card')?.getAttribute('data-message'), 'opencode wants to: cat /Users/admin/a.mjs');
  assert.match(other.$('.approval-cmd')?.textContent ?? '', /"query": "x"/);
  await other.unmount();
  const untitled = await render(h(AcpPermission, { req: req(undefined, null), cwd: '/r', agent: 'opencode' }));
  assert.equal(untitled.$('.card')?.getAttribute('data-message'), 'opencode is asking for permission');
  await untitled.unmount();
  // a request with no known source reads the same sentence, naming 'the agent' (shared.tsx NO_SOURCE is 'The agent')
  const anon = await render(h(AcpPermission, { req: req(raw), cwd: '/r', agent: 'The agent' }));
  assert.equal(anon.$('.card')?.getAttribute('data-message'), 'Allow the agent to use files in /Users/admin?');
  await anon.unmount();
});
