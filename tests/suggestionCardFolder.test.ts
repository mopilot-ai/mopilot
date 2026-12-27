// src/components/thread/SuggestionCard.tsx: a row for a bot's worker is checked for a worktree in the folder it starts in (the proposal's own), not in the folder of the bot's chat.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { fakeStore, render, flush } from './support/pages-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import { stubStore } from './support/stubs.ts';

const { createElement: h, act } = await import('react');
const store = fakeStore<any>({ archived: [], runtime: {}, segments: {}, basicHarnesses: [], threads: { top: { cwd: '/home/bot' } } });
store.setState({ claudeArchived: {}, agentTabs: {} });
/** the folders that are repositories; the bot's home is none */
const lists: Record<string, any> = { '/shop': { current: 'main', default: 'main', branches: ['main'], commits: true } };
const loads: string[] = [];
let notify: (v: any) => void = () => {};
stubStore(
  { useStore: store.useStore, getState: store.get, openInSplit: () => {}, chatKind: () => 'codex', toast: () => {} },
  { 'src/store/core.ts': { setPrefs: () => {} } },
);
mock.module('../src/session/harness/select.ts', {
  namedExports: { useHarnessModels: () => [], useEffectiveSelection: () => ({ model: null }) },
});
mock.module('../src/lib/flags.ts', {
  namedExports: { useEnabledHarnesses: () => ['codex'], harnessEnabled: (h: string) => h === 'codex', isEnabled: () => false },
});
mock.module('../src/session/useChatRowState.ts', {
  namedExports: { useChatRowState: () => ({ state: 'working' }), useChatTurn: () => 'idle', retryChatState: async () => {} },
});
installNativeStub({
  git: { branches: async (p: string) => (loads.push(p), lists[p] ?? null) },
  orchestration: {
    snapshot: async () => ({ children: {}, deliveries: {}, proposals: {}, queue: [], plans: {}, wrapUps: {} }),
    onChanged: (cb: any) => ((notify = cb), () => {}),
    task: async () => undefined,
  },
});
const { TurnSuggestions } = await import('../src/components/thread/SuggestionCard.tsx');
const { markWindowReady } = await import('../src/lib/windowReady.ts');
markWindowReady();

const proposal = (o: any = {}) => ({
  parentId: 'top',
  kind: 'own_initiative',
  title: 'T',
  prompt: 'Brief',
  status: 'open',
  chatId: null,
  expiresAt: 9e15,
  waiting: false,
  place: 'worktree',
  ...o,
});

test("a bot's worker row says where it really starts: a worktree in a repository, the folder where it is none", async () => {
  const calls = [
    { kind: 'proposed' as const, taskId: 'a', title: 'Cart', offer: false },
    { kind: 'proposed' as const, taskId: 'b', title: 'Notes', offer: false },
  ];
  const v = await render(h(TurnSuggestions, { calls, threadId: 'top' }));
  await flush();
  await act(async () =>
    notify({
      children: {},
      deliveries: {},
      proposals: { a: proposal({ title: 'Cart', folder: '/shop' }), b: proposal({ title: 'Notes', folder: '/plain' }) },
      queue: [],
      plans: {},
      wrapUps: {},
    }),
  );
  await flush();
  const places = [...v.host.querySelectorAll('.suggest-row-place')].map((e) => e.textContent);
  // each names the folder it starts in, which is not the chat's
  assert.deepEqual(places, ['In a worktree of shop', 'In plain']);
  assert.ok(loads.includes('/shop') && loads.includes('/plain'), 'each row reads its own folder');
  await v.unmount();
});
