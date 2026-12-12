// src/store/projects.ts retireWorktree: a chat's worktree that was adopted in place is left alone when the chat is archived or deleted.
import { test, mock, beforeEach, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadStore, callsOf, impl, resetAll, flush, bootImpls, resolvedEnvironment } from './support/store-harness.ts';

mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
const { store, resetState } = await loadStore();
const { retireWorktree } = await import('../src/store/projects.ts');

before(async () => {
  bootImpls();
  await store.boot();
  await flush();
});
beforeEach(() => {
  resetState();
  resetAll();
  impl['session.snapshot'] = async () => null;
});

test('an adopted worktree gets no cleanup script and starts no prune; one MoPilot made still gets both', async () => {
  store.useStore.setState({ home: '/home/me', threads: {} });
  impl['api.threadList'] = async () => ({ data: [], nextCursor: null });
  // the project's cleanup script, as main resolves it (environment.toml, else Conductor's files)
  impl['env.resolve'] = async () => resolvedEnvironment({ source: 'environment', cleanup: 'down' });
  impl['env.runScript'] = async () => ({ exitCode: 0, output: '' });
  // it stays where it is, and the tool that made it may still use it
  impl['git.worktreeInfo'] = async () => ({ repo: '/w/repo', path: '/conductor/workspaces/app/tokyo', adopted: true });
  await retireWorktree('/conductor/workspaces/app/tokyo');
  assert.equal(callsOf('env.runScript').length, 0);
  assert.equal(callsOf('git.worktreePrune').length, 0);
  impl['git.worktreeInfo'] = async () => ({ repo: '/w/repo', path: '/wt/x' });
  await retireWorktree('/wt/x');
  assert.deepEqual(callsOf('env.runScript'), [['/wt/x', 'down']]);
  assert.equal(callsOf('git.worktreePrune').length, 1);
});

test('a chat opened in the worktree while its cleanup script waited for approval keeps it', async () => {
  store.useStore.setState({ home: '/home/me', threads: {} });
  const { useWorktreeScripts, answerScript } = await import('../src/store/worktreeScripts.ts');
  impl['api.threadList'] = async () => ({ data: [], nextCursor: null });
  impl['env.resolve'] = async () =>
    resolvedEnvironment({ source: 'orca', pending: { cleanup: { script: 'down', hash: 'h', changed: false } } });
  impl['git.worktreeInfo'] = async () => ({ repo: '/w/repo', path: '/wt/z' });
  for (const reopened of [true, false]) {
    store.useStore.setState({ threads: {} });
    const retired = retireWorktree('/wt/z');
    await flush();
    if (reopened) store.useStore.setState({ threads: { t: { id: 't', cwd: '/wt/z' } as any } });
    answerScript(useWorktreeScripts.getState().asks[0].key, 'never');
    await retired;
    assert.equal(callsOf('git.worktreePrune').length, reopened ? 0 : 1);
  }
});

test("a new worktree is narrowed to the folder's picked sparse preset, and only that folder's", async () => {
  const { newWorktree } = await import('../src/store/projects.ts');
  impl['git.worktreeAdd'] = async () => ({ ok: true, path: '/wt/s', worktree: '/wt/s', repo: '/src/mono', branch: 'mopilot/s' });
  impl['env.resolve'] = async () => resolvedEnvironment();
  store.useStore.setState({ home: '/home/me' });
  const { chooseSparse } = await import('../src/store/sparseChoice.ts');
  chooseSparse('/src/mono', { id: 'w', name: 'web', directories: ['apps/web'] });
  // as saved now, not as picked: another window may have changed it
  impl['env.sparsePresets'] = async () => [{ id: 'w', name: 'web', directories: ['apps/web', 'docs'] }];
  await newWorktree('/src/mono');
  await newWorktree('/src/other');
  assert.deepEqual(
    callsOf('git.worktreeAdd').map((c: any) => c[1].sparse),
    [['apps/web', 'docs'], undefined],
  );
  // deleted since: refused once, and unpicked
  impl['env.sparsePresets'] = async () => [];
  await assert.rejects(newWorktree('/src/mono'), /The sparse preset “web” was deleted\. Pick again\./);
  assert.equal(callsOf('git.worktreeAdd').length, 2);
  await newWorktree('/src/mono');
  assert.equal(callsOf('git.worktreeAdd').at(-1)![1].sparse, undefined);
  // the flow off: a picked preset is never read, let alone sent
  impl['flags.isEnabled'] = () => false;
  const before = callsOf('env.sparsePresets').length;
  await newWorktree('/src/mono');
  assert.equal(callsOf('git.worktreeAdd').at(-1)![1].sparse, undefined);
  assert.equal(callsOf('env.sparsePresets').length, before, 'not read again with the flow off');
});
