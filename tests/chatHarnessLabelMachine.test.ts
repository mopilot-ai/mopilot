// A chat on a machine is named by the agent its Host last said it runs on (src/store/chats.ts chatHarnessLabel): a switch there keeps the chat's id, so the id's agent is the first one, not the current one.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mockSource } from './support/stubs.ts';

let onMachine = new Set<string>();
mockSource('src/lib/hostChats.ts', {
  onMachineNow: (id: string | null) => !!id && onMachine.has(id),
  hostOfChatNow: (id: string | null) => (id && onMachine.has(id) ? 'box' : ''),
  noteHostChat: () => undefined,
  reloadHostChats: async () => undefined,
  subscribeHostChats: () => () => undefined,
  useHostChats: () => ({ owners: new Map(), status: 'known', answered: true }),
  machineOfChat: () => null,
  chatFolderHere: (_id: string, cwd: string) => cwd,
  resetHostChats: () => undefined,
  retryDelay: () => 0,
});
const { loadStore, impl, resetAll } = await import('./support/store-harness.ts');
const { store, resetState } = await loadStore();
const set = store.useStore.setState;

beforeEach(() => {
  resetState();
  resetAll();
  onMachine = new Set();
  impl['acp.acpLabelOf'] = (id: string) => (id.startsWith('acp:opencode:') ? 'opencode' : `label ${id}`);
});

test('a machine chat that started on a basic agent and moved to Claude Code is named Claude Code, and back again', () => {
  onMachine = new Set(['acp:opencode:c']);
  assert.equal(store.chatHarnessLabel('acp:opencode:c'), 'opencode', 'no switch yet: the agent its id names');
  set({ chatConfig: { 'acp:opencode:c': { hostAgent: 'claude' } } });
  assert.equal(store.chatHarnessLabel('acp:opencode:c'), 'Claude Code');
  set({ chatConfig: { 'acp:opencode:c': { hostAgent: 'codex' } } });
  assert.equal(store.chatHarnessLabel('acp:opencode:c'), 'Codex');
  set({ chatConfig: { 'acp:opencode:c': { hostAgent: 'acp:kimi' } } });
  assert.equal(store.chatHarnessLabel('acp:opencode:c'), 'Kimi Code', 'a basic agent the Host names by its wire kind');
});

test('a Claude Code chat on a machine moved to a basic agent is named by that agent', () => {
  onMachine = new Set(['acp:host-claude:c']);
  set({ chatConfig: { 'acp:host-claude:c': { hostAgent: 'acp:opencode' } } });
  assert.equal(store.chatHarnessLabel('acp:host-claude:c'), 'opencode');
});

test('an agent the Host named once does not rename a chat that is no longer on a machine, nor one the Host said nothing of', () => {
  set({ chatConfig: { 'acp:opencode:c': { hostAgent: 'claude' }, plain: { hostAgent: '' } } });
  assert.equal(store.chatHarnessLabel('acp:opencode:c'), 'opencode', 'back on This Mac: the chat’s own agent');
  onMachine = new Set(['plain']);
  assert.equal(store.chatHarnessLabel('plain'), 'Codex', 'an empty word from the Host is no agent');
});
