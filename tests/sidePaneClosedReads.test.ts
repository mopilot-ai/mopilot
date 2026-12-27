// A closed side pane (kept mounted for its browser pages and shells) runs no git and reads no file, however long it stays closed, and reads once when it opens.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h, act } from 'react';
import { autoMock, mockStore, resetStore, render, settle } from './support/thread-kit.ts';
import { installNativeStub } from './support/ports/native.ts';

mockStore({ openChanges: () => {} });
autoMock('src/components/panels/BrowserPanel.tsx', 'BrowserPanel', { BrowserPanel: () => null });
autoMock('src/session/harness/claude.ts', 'claude');
autoMock('src/components/composer/Composer.tsx', 'composer');
autoMock('src/components/thread/ThreadView.tsx', 'thread', { ThreadView: () => null });
autoMock('src/components/tasks/TasksTab.tsx', 'tasks');
autoMock('src/components/panels/TerminalPanel.tsx', 'term', { TermView: () => null });

const calls: string[] = [];
const hit = (name: string) => calls.push(name);
let onDisk = 'one\n';
/** Files with a text of their own; null is one that is gone. */
const disk = new Map<string, string | null>();
const DIFF = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n';
installNativeStub({
  fs: {
    readText: async (path: string) => (hit('readText'), disk.has(path) ? disk.get(path) : onDisk),
    // the worktree folder is gone with the file the test removes
    exists: async (path: string) => path !== '/repo' || disk.get('/repo/a.txt') !== null,
  },
  git: {
    info: async (cwd: string) => (hit('info'), { root: cwd }),
    status: async () => (hit('status'), { files: [{ path: 'a.ts', code: ' M' }] }),
    diff: async () => (hit('diff'), DIFF),
    run: async (_cwd: string, args: string[]) => (
      hit('run'), { ok: true, stdout: args.includes('--show-toplevel') ? '/repo\n' : args[0] === 'diff' ? DIFF : '' }
    ),
  },
  prMonitor: {
    snapshot: async () => null,
    onChanged: () => () => {},
    finishState: async () => (
      hit('finishState'), { branch: 'f', defaultBranch: 'main', upstream: null, ahead: 0, behind: 0, hasRemote: true }
    ),
  },
});
const { SidePane } = await import('../src/components/panels/SidePane.tsx');
const { FILE_WATCH_MS, CLOSED_FILE_WATCH_MS } = await import('../src/components/panels/files/FilePreview.tsx');
const { useStore } = await import('../src/store/core.ts');
HTMLElement.prototype.animate = (() => ({ cancel() {} })) as never;

const { GIT_POLL_MS, GIT_IDLE_POLL_MS } = await import('../src/lib/gitPoll.ts');
const MINUTES_10 = 600_000;
const STEP = 5000;
async function tenMinutes() {
  for (let at = 0; at < MINUTES_10; at += STEP) {
    await act(async () => mock.timers.tick(STEP));
    await settle();
  }
}
// a test that fails must not leave the next one a mocked clock
test.afterEach(() => mock.timers.reset());
const count = () => calls.splice(0).reduce<Record<string, number>>((n, c) => ({ ...n, [c]: (n[c] ?? 0) + 1 }), {});

async function pane(tab: Record<string, unknown>, running: boolean, request: Record<string, unknown> = {}) {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  resetStore({
    paneTabs: [{ id: 'br', kind: 'browser' }, tab],
    paneActive: tab.id,
    paneFull: false,
    agentTabs: {},
    segments: {},
    diffPanel: { open: false, ...request },
    prefs: {},
    drafts: {},
    threads: {},
    savedProjects: [],
    runtime: { a: { turns: [{ id: 't', items: [], status: running ? 'inProgress' : 'completed' }], activeTurnId: running ? 't' : null } },
  });
  const element = (hidden: boolean, leaving = false) => h(SidePane, { cwd: '/repo', threadId: 'a', hidden, leaving });
  const view = await render(element(false));
  const show = async (hidden: boolean, leaving = false) => {
    await view.rerender(element(hidden, leaving));
    for (let i = 0; i < 10; i++) await settle();
  };
  await show(false);
  return { view, show, done: async () => (await view.unmount(), count()) };
}

for (const running of [false, true]) {
  test(`Changes behind a closed pane reads nothing while ${running ? 'a turn runs' : 'idle'}, and once when opened`, async () => {
    const p = await pane({ id: 'ch', kind: 'changes' }, running);
    count();
    // what one read of the pane costs: the poll's next one
    count();
    await act(async () => mock.timers.tick(running ? GIT_POLL_MS : GIT_IDLE_POLL_MS));
    for (let i = 0; i < 10; i++) await settle();
    const one = count();
    // sliding shut is not shut: it still shows what it reads
    await p.show(false, true);
    await tenMinutes();
    const open = count();
    assert.ok(open.status > 0, 'an open pane polls');
    await p.show(true);
    count();
    await tenMinutes();
    assert.deepEqual(count(), {});
    await p.show(false);
    const back = count();
    // the diff's read, and the branch comparison's one for its review comments
    assert.deepEqual(back, { ...one, status: one.status + 1 }, 'read at once, once');
    console.log(`# open pane, 10 min, running=${running}: ${JSON.stringify(open)}`);
    await p.done();
  });
}

test('the branch comparison and its review comments rest behind a closed pane too', async () => {
  const p = await pane({ id: 'ch', kind: 'changes' }, false, { scope: 'branch' });
  await p.show(true);
  count();
  await tenMinutes();
  assert.deepEqual(count(), {});
  await p.show(false);
  assert.ok(count().status >= 1, 'read again when opened');
  await p.done();
});

test('a file behind a closed pane is not read, and shows what changed on disk once opened', async () => {
  onDisk = 'one\n';
  const p = await pane({ id: 'f', kind: 'file', path: '/repo/a.txt' }, false);
  const text = () => p.view.host.textContent ?? '';
  await p.show(true);
  count();
  onDisk = 'two\n';
  await tenMinutes();
  assert.deepEqual(count(), {});
  await p.show(false);
  assert.deepEqual(count(), { readText: 1 });
  assert.ok(text().includes('a.txt'));
  await p.done();
});

test('a worktree file behind a closed pane is still noted, so it moves to the main copy once the worktree is gone', async () => {
  disk.set('/repo/a.txt', 'one\n').set('/main/a.txt', 'one\n');
  const p = await pane({ id: 'f', kind: 'file', path: '/repo/a.txt', ownerChat: 'a' }, false);
  const runtime = (running: boolean) =>
    act(async () => useStore.setState({ runtime: { a: { turns: [], activeTurnId: running ? 't' : null } } } as never));
  const ticks = async () => {
    for (let i = 0; i < 2; i++) {
      await act(async () => mock.timers.tick(FILE_WATCH_MS));
      for (let j = 0; j < 10; j++) await settle();
    }
  };
  await act(async () => useStore.setState({ worktreeOf: { a: '/main' }, threads: { a: { id: 'a', cwd: '/repo' } } } as never));
  await settle();
  await p.show(true);
  count();
  await tenMinutes();
  assert.deepEqual(count(), { readText: MINUTES_10 / CLOSED_FILE_WATCH_MS }, 'idle: seldom');
  await runtime(true);
  // the agent edits, merges and removes the worktree in one turn
  disk.set('/repo/a.txt', 'two\n').set('/main/a.txt', 'two\n');
  await ticks();
  disk.set('/repo/a.txt', null);
  await runtime(false);
  await p.show(false);
  await ticks();
  assert.equal(useStore.getState().paneTabs.find((t: { kind: string }) => t.kind === 'file')?.path, '/main/a.txt');
  await p.done();
});

test('the new-chat composer\u2019s pane, with no chat of its own, reads nothing closed either', async () => {
  const p = await pane({ id: 'ch', kind: 'changes' }, false);
  await p.view.rerender(h(SidePane, { cwd: '/repo', threadId: null, hidden: true, leaving: false }));
  for (let i = 0; i < 10; i++) await settle();
  count();
  await act(async () => mock.timers.tick(MINUTES_10));
  await settle();
  assert.deepEqual(count(), {});
  await p.done();
});
