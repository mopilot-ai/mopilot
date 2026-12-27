// The badge tells the reader which read is the minute's poll; coming back to the window reads a resting row, at most once a minute.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';
import { installNativeStub } from './support/ports/native.ts';
import { stubStore } from './support/stubs.ts';

const asked: unknown[] = [];
installNativeStub({ peer: { referenceHistory: async () => ({}) } });
mock.module('../src/session/open.ts', { namedExports: { openFile: () => {}, openMessagePath: () => {}, openLink: () => {} } });
mock.module('../src/session/pullRequestReader.ts', {
  namedExports: {
    readPullRequest: Object.assign(async (_id: string, _cwd: string, fresh: unknown) => (asked.push(fresh), null), {
      known: () => undefined,
    }),
  },
});
stubStore({
  nativeOf: () => 'native',
  useStore: Object.assign((fn: any) => fn({ conn: 'ready', runtime: {} }), { getState: () => ({ runtime: {} }) }),
});
const { createElement, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { ThreadPullRequestBadge } = await import('../src/components/sidebar/ThreadPullRequestBadge.tsx');

test('the poll reads as a poll, and a return to the window reads in full once a minute', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
  const root = createRoot(document.createElement('div') as any);
  const focus = () => act(async () => void window.dispatchEvent(new window.Event('focus')));
  try {
    await act(async () => root.render(createElement(ThreadPullRequestBadge, { threadId: 'chat', updatedAt: 1 })));
    asked.length = 0;
    await act(async () => mock.timers.tick(60_000));
    assert.deepEqual(asked.splice(0), ['poll']);
    await focus();
    assert.deepEqual(asked.splice(0), [true]);
    await act(async () => mock.timers.tick(10_000));
    await focus();
    assert.deepEqual(asked.splice(0), ['poll']);
    // that return is owed: the next poll reads in full for it, and only that one
    await act(async () => mock.timers.tick(50_000));
    assert.deepEqual(asked.splice(0), [true]);
    await act(async () => mock.timers.tick(60_000));
    assert.deepEqual(asked.splice(0), ['poll']);
    await focus();
    assert.deepEqual(asked.splice(0), [true]);
    // a clock set back does not hold the next return off until it has caught up
    mock.timers.setTime(1000);
    await focus();
    assert.deepEqual(asked.splice(0), [true]);
  } finally {
    await act(async () => root.unmount());
    mock.timers.reset();
  }
});
