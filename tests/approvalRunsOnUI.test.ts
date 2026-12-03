// The Mac's docked approval card with `chat.approvalTarget` on: "<computer> · <folder>" under the command, on a Codex command, a Claude Code tool and an ACP permission, for a chat of this computer and one on a machine; the older "in <folder>" line goes. Off, the card is as it was.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import * as react from 'react';
import { iconStubs, mockSource, popoverStubs, stubStore } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';

const f: any = { on: true, location: { machine: null, pending: false }, state: { segments: {}, runtime: {} } };
stubStore({
  useStore: Object.assign((s: any) => s(f.state), { getState: () => f.state, subscribe: () => () => {} }),
  chatHarnessLabel: () => 'Claude Code',
  chatOf: (id: string) => id,
  resolveRequest: () => {},
  toast: () => {},
  toastFailure: () => () => {},
  sendOrDraft: async () => {},
});
mockSource('src/lib/chatMachine.ts', { useChatMachine: () => f.location });
mockSource('src/components/diff/DiffView.tsx', { InlineDiff: () => null, fileChangeToDiff: () => null });
mockSource('src/components/ui/Popover.tsx', popoverStubs());
mockSource('src/components/ui/icons.tsx', iconStubs());
mockSource('src/components/thread/approvals/CardClock.tsx', { CardClock: () => null });
installNativeStub({ flags: { isEnabled: (key: string) => key === 'chat.approvalTarget' && f.on } });

const { act, createElement } = react;
const { createRoot } = await import('react-dom/client');
const { CommandApproval } = await import('../src/components/thread/approvals/requestCards.tsx');
const { ClaudeToolApproval, AcpPermission } = await import('../src/components/thread/approvals/toolCards.tsx');
const { ApprovalFolder, thisComputer } = await import('../src/components/thread/approvals/RunsOn.tsx');

let root: ReturnType<typeof createRoot> | null = null;
let box: HTMLElement;
async function render(card: any, props: any, folder = '/Users/du/code/api') {
  box = document.createElement('div');
  document.body.append(box);
  root = createRoot(box);
  await act(async () => root!.render(createElement(ApprovalFolder.Provider, { value: folder }, createElement(card, props))));
}
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  box?.remove();
  Object.assign(f, { on: true, location: { machine: null, pending: false } });
});

const lines = () => [...box.querySelectorAll('.approval-cwd')].map((el) => el.textContent);
const codex = (params: any) => ({
  req: { id: 1, threadId: 'c', method: 'item/commandExecution/requestApproval', params: { command: 'npm test', ...params } },
  cwd: '/Users/du/code/api',
  more: 0,
  agent: 'Codex',
});

test('a Codex command names this computer and its own folder, once', async () => {
  await render(CommandApproval, codex({ cwd: '/Users/du/code/web' }));
  assert.deepEqual(lines(), ['This Mac · ~/code/web']);
});

test('with no folder of its own the line names the chat folder, and a machine chat its machine', async () => {
  f.location = { machine: { id: 'ssh:box', name: 'devbox', away: false, row: { name: 'devbox' } }, pending: false };
  await render(CommandApproval, codex({}), '/home/ci/api');
  assert.deepEqual(lines(), ['devbox · ~/api']);
});

test('a machine no longer listed is not named, and its id is never shown', async () => {
  f.location = { machine: { id: 'ssh:box', name: 'ssh:box', away: false }, pending: false };
  await render(CommandApproval, codex({}), '/home/ci/api');
  assert.deepEqual(lines(), ['~/api']);
});

test("a Host's chat that reads as local, as it does while Host is closed to the account, is not called this computer's", async () => {
  const card = codex({});
  card.req.threadId = 'acp:host-claude:3f2b6f58-4a1e-4e0b-9b7c-1d2e3f4a5b6c';
  await render(CommandApproval, card);
  assert.deepEqual(lines(), ['~/code/api']);
});

test('with neither a computer nor a folder known, the card has no line', async () => {
  f.location = { machine: null, pending: true };
  await render(CommandApproval, codex({}), '');
  assert.deepEqual(lines(), []);
});

test('while the chat machine is not known yet, no computer is named', async () => {
  f.location = { machine: null, pending: true };
  await render(CommandApproval, codex({}));
  assert.deepEqual(lines(), ['~/code/api']);
});

test("MoPilot's own cards and a Claude Code MCP tool carry no line", async () => {
  await render(ClaudeToolApproval, {
    req: { id: 'cperm-2', method: 'claude/toolApproval', params: { toolName: 'mcp__sage__this_mac_control', input: {} } },
    cwd: '/Users/du/code/api',
  });
  assert.deepEqual(lines(), []);
});

test("an older folder line is not lost while the machine is unknown: the request's own folder still shows", async () => {
  f.location = { machine: null, pending: true };
  await render(CommandApproval, codex({ cwd: '/srv/prod' }));
  assert.deepEqual(lines(), ['/srv/prod']);
});

test('Claude Code and ACP cards carry the same line', async () => {
  await render(ClaudeToolApproval, {
    req: { id: 'cperm-1', method: 'claude/toolApproval', params: { toolName: 'Bash', input: { command: 'ls' } } },
    cwd: '/Users/du/code/api',
  });
  assert.deepEqual(lines(), [`${thisComputer(true)} · ~/code/api`]);
  await act(async () => root!.unmount());
  box.remove();
  await render(AcpPermission, {
    req: { id: 'a', threadId: 'c', method: 'acp/permission', params: { toolCall: { title: 'ls' }, options: [] } },
    cwd: '/Users/du/code/api',
    agent: 'Gemini',
    host: false,
  });
  assert.deepEqual(lines(), ['This Mac · ~/code/api']);
});

test('off, the card keeps its older folder line only', async () => {
  f.on = false;
  await render(CommandApproval, codex({ cwd: '/Users/du/code/web' }));
  assert.deepEqual(lines(), ['in /Users/du/code/web']);
});

test('off a Mac the computer is "This computer"', () => assert.equal(thisComputer(false), 'This computer'));
