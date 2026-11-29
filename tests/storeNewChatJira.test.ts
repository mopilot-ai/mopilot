// src/store/chatCreation.ts with a Jira issue picked in the branch menu by its link: it is read again when the chat starts, the first message carries its quoted text, a failed read starts nothing, and the pick ends with the chat.
import { test, mock, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadStore, callsOf, impl, resetAll, flush, bootImpls } from './support/store-harness.ts';

mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
const { store: S, resetState } = await loadStore();
const st = () => S.useStore.getState();
const set = S.useStore.setState;

const URL = 'https://acme.atlassian.net/browse/ENG-12';
const CONTEXT = 'This chat starts from Jira issue ENG-12 …';
const read = (over: object = {}) => ({
  ok: true,
  kind: 'jira',
  key: 'ENG-12',
  title: 'Fix login',
  url: URL,
  state: 'To Do',
  done: false,
  branch: null,
  context: CONTEXT,
  ...over,
});
const pick = () => ({ path: '/w/p', branch: null, jira: { url: URL, key: 'ENG-12', title: 'Fix login' } });
const lastToast = () => st().toasts.at(-1)!.text;

before(async () => {
  bootImpls();
  await S.boot();
  await flush();
});
beforeEach(() => {
  resetState();
  resetAll();
  impl['session.snapshot'] = async () => null;
  impl['jira.issue'] = async () => read();
  impl['git.switchBranch'] = async () => ({ ok: true });
  impl['git.worktreeAdd'] = async () => ({ ok: true, path: '/wt/1', worktree: '/wt/1', branch: 'mopilot/1', repo: '/w/p' });
  impl['codex.startThread'] = async (p: any) => ({ thread: { id: `cx-${p.cwd}`, cwd: p.cwd } });
  impl['proxy.send'] = async () => ({ action: 'started', id: 'turn' });
  set({
    conn: 'ready',
    home: '/home/me',
    newChatProjectId: 'p',
    savedProjects: [{ id: 'p', name: 'P', roots: [{ path: '/w/p' }], source: 'codex', codexId: 'cxp' }],
    prefs: { ...st().prefs, defaultHarness: 'claude' },
    claude: { status: { state: 'apikey' } as any, models: [] },
  });
});

test('the issue is read again by its link, the first message carries it, and the pick ends with the chat', async () => {
  S.setNewChatWorktree(true);
  set({ newChatBranch: pick() });
  const id = await S.createChatThread('Fix it');
  assert.deepEqual(callsOf('jira.issue'), [[URL]]);
  assert.equal(callsOf('git.worktreeAdd')[0][1].newBranch, undefined, 'Jira suggests no branch: the usual one');
  assert.deepEqual(st().handoffCarry[id!], { text: CONTEXT, fromTitle: 'ENG-12 Fix login', issue: true });
  assert.equal(st().newChatBranch, null);
});

test('an issue that can’t be read again starts nothing, says why, and keeps the pick', async () => {
  for (const answer of [{ ok: false, error: 'Jira refused the token: it was revoked or is wrong.' }, read({ context: undefined })]) {
    impl['jira.issue'] = async () => answer;
    const p = pick();
    set({ newChatBranch: p });
    assert.equal(await S.createChatThread('x'), null);
    assert.equal(
      lastToast(),
      `Failed to start chat: ${'error' in answer ? answer.error : 'Jira returned incomplete issue data. Try again.'}`,
    );
    assert.equal(st().newChatBranch, p);
  }
});
