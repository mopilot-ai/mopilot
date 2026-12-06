// src/store/chatCreation.ts: a new chat on this Mac that nothing here can run, nor stand in for, is refused as a machine refuses one (shared/harnessStart.mjs), the draft kept; one still being looked for starts.
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadStore, callsOf, impl, resetAll } from './support/store-harness.ts';

mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
const { store: S, resetState } = await loadStore();
const st = () => S.useStore.getState();
const set = S.useStore.setState;

beforeEach(() => {
  resetState();
  resetAll();
  impl['session.snapshot'] = async () => null;
  impl['claude.startClaudeThread'] = (o: any) => `cl-${o.cwd}`;
  // Codex signed out, Claude Code signed out, no basic harness: nothing here can run a chat
  set({
    conn: 'ready',
    requiresAuth: true,
    claude: { status: { state: 'signin' } as any, models: [] },
    basicHarnesses: [],
    basicListed: true,
    prefs: { ...st().prefs, defaultHarness: 'codex', newChatStart: 'default' } as any,
    newChatCwd: '/w/p',
    toasts: [],
  });
});

test('nothing on this Mac can run the chat: refused with why and the way to Harness settings, nothing started', async () => {
  assert.equal(await S.createChatThread('hello'), null);
  const toast = st().toasts.at(-1)!;
  assert.equal(toast.text, 'Codex isn’t signed in; no agent is ready on this Mac');
  assert.equal(toast.action?.label, 'Harness settings');
  assert.equal(callsOf('claude.startClaudeThread').length, 0);
  toast.action!.run();
  assert.deepEqual(st().route, { name: 'settings', section: 'harnesses' });
  assert.equal(S.newChatBlocked(), 'Codex isn’t signed in; no agent is ready on this Mac');
});

test('a harness still being looked for may yet run, so the chat starts on it', async () => {
  set({ prefs: { ...st().prefs, defaultHarness: 'claude' } as any, claude: { status: { state: 'detecting' } as any, models: [] } });
  assert.equal(S.newChatBlocked(), null);
  assert.equal(await S.createChatThread('hello'), 'cl-/w/p');
});

test('while Codex has not started yet or the basic harnesses are not listed yet, what can run is not known: nothing is refused', () => {
  set({ conn: 'idle' });
  assert.equal(S.newChatBlocked(), null);
  set({ conn: 'ready', basicListed: false } as any);
  assert.equal(S.newChatBlocked(), null);
});

test('one that can stand in runs the chat, so nothing is refused', () => {
  set({ claude: { status: { state: 'ready' } as any, models: [] } });
  assert.equal(S.newChatBlocked(), null);
  assert.equal(S.defaultHarness().kind, 'claude');
});
