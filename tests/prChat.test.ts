// A chat started from a pull request or issue page (src/components/pages/pullRequest/prChat.ts): in the project that has the repository's checkout, else where a new chat would go, with the request sent or the failure said.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { mockSource } from './support/stubs.ts';

const log: unknown[][] = [];
let fails = false;
const savedProjects = [{ id: 'p1', roots: [{ path: '/work/Demo' }] }];
mockSource('src/store/core.ts', {
  useStore: { getState: () => ({ savedProjects }) },
  toast: (text: string, kind: string) => log.push(['toast', text, kind]),
});
mockSource('src/store/projects.ts', { currentCwdForNewChat: () => '/home' });
mockSource('src/store/panes.ts', { navigate: (route: unknown) => log.push(['navigate', route]) });
mockSource('src/store/actions.ts', {
  startDefaultChat: async (cwd: string, project: string | null) => {
    if (fails) throw new Error('no harness');
    log.push(['start', cwd, project]);
    return 'c1';
  },
});
mockSource('src/store/send.ts', { sendOrDraft: async (id: string, text: string) => void log.push(['send', id, text]) });
const { startRepoChat } = await import('../src/components/pages/pullRequest/prChat.ts');

test('the repository’s checkout, else the new chat’s folder; a failure is a toast', async () => {
  await startRepoChat('demo', 'review it');
  await startRepoChat('elsewhere', 'again');
  assert.deepEqual(log, [
    ['start', '/work/Demo', 'p1'],
    ['navigate', { name: 'thread', id: 'c1' }],
    ['send', 'c1', 'review it'],
    ['start', '/home', null],
    ['navigate', { name: 'thread', id: 'c1' }],
    ['send', 'c1', 'again'],
  ]);
  log.length = 0;
  fails = true;
  await startRepoChat('demo', 'x');
  assert.deepEqual(log, [['toast', 'no harness', 'error']]);
});
