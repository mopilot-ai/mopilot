// src/store/rename.ts renameThread for a switched chat (#5929): its name is the chat's, so main writes it into every session
// behind it (chats:rename, electron/session/chatTitle.cjs), whichever harness the chat started on.
import { test, mock, beforeEach, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadStore, callsOf, impl, resetAll, flush, bootImpls } from './support/store-harness.ts';

mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
const { store, resetState } = await loadStore();
const S = store;
const st = () => S.useStore.getState();
const set = S.useStore.setState;

before(async () => {
  bootImpls();
  await S.boot();
  await flush();
});
beforeEach(() => {
  resetState();
  resetAll();
});

test('renaming a switched chat (on an ACP agent too) names every session behind it through main (#5929)', async () => {
  const seg = (harness: string, nativeId: string, start: number) => ({ harness, nativeId, start }) as any;
  set({
    threads: {
      'claude:s1': { id: 'claude:s1', name: 'a' } as any,
      cx1: { id: 'cx1', name: 'b' } as any,
      'acp:k:1': { id: 'acp:k:1' } as any,
    },
    // a Claude chat now on Codex, a Codex chat now on Claude Code, and an ACP chat now on Codex
    segments: {
      'claude:s1': [seg('claude', 's1', 0), seg('codex', 'cx9', 2)],
      cx1: [seg('codex', 'cx1', 0), seg('claude', 's9', 1)],
      'acp:k:1': [seg('acp:k', '1', 0), seg('codex', 'cx8', 1)],
    },
  });
  const asked = callsOf('run.runSemantic').length;
  const acp = callsOf('acp.acpRename').length;
  await S.renameThread('claude:s1', 'On Codex now');
  await S.renameThread('cx1', 'Marketing自动化');
  await S.renameThread('acp:k:1', 'Agent first');
  assert.deepEqual(callsOf('chats.rename'), [
    ['claude:s1', 'On Codex now'],
    ['cx1', 'Marketing自动化'],
    ['acp:k:1', 'Agent first'],
  ]);
  assert.equal(callsOf('run.runSemantic').length, asked, 'not through one segment');
  assert.equal(callsOf('acp.acpRename').length, acp, 'not only on its first session');
  assert.equal((st().threads.cx1 as any).name, 'Marketing自动化');
  // a session that refused while the others took it: said, and the chat shows the new name
  impl['chats.rename'] = async () => ({ failed: ['Claude Code is not signed in'] });
  await S.renameThread('cx1', 'Partly');
  assert.equal(st().toasts.at(-1)?.text, "Couldn't rename the chat everywhere: Claude Code is not signed in");
  assert.equal((st().threads.cx1 as any).name, 'Partly');
  // no session took it: said, and the chat keeps its name
  impl['chats.rename'] = async () => Promise.reject(new Error('Codex is not running'));
  await S.renameThread('cx1', 'Nowhere');
  assert.equal(st().toasts.at(-1)?.text, "Couldn't rename the chat: Codex is not running");
  assert.equal((st().threads.cx1 as any).name, 'Partly');
});
