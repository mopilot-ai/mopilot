// Restack through main's PR monitor IPC (electron/app/ipc/prStack.cjs): a tracked PR whose parent merged moves onto that parent's base, a host without restacking says so, and the window must be the app's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prMonitorFixture } from './support/pr-monitor-fixture.ts';
import { selectSegment } from './support/controller/fixture.ts';

const url = 'https://github.com/o/r/pull/1';

test('Restack moves the tracked PR onto its merged parent’s base and reads it again', async () => {
  const f = prMonitorFixture();
  try {
    const child = { url, title: 'Child', state: 'OPEN', headRefName: 'child', baseRefName: 'parent', isCrossRepository: false };
    const parent = {
      url: 'https://github.com/o/r/pull/2',
      title: 'Parent',
      state: 'MERGED',
      headRefName: 'parent',
      baseRefName: 'main',
      isCrossRepository: false,
    };
    const calls: string[][] = [];
    f.deps.github = async (_cmd: string, args: string[]) => {
      calls.push(args);
      if (args[1] === 'edit') child.baseRefName = args.at(-1)!;
      const value =
        args[1] === 'list'
          ? args.includes('--head') && args.includes('parent')
            ? [parent]
            : []
          : { ...child, headRefOid: 'head', mergeable: 'MERGEABLE', statusCheckRollup: [] };
      return { ok: true, stdout: JSON.stringify(value), stderr: '' };
    };
    selectSegment(f.controller, f.chats, 'chat', [['codex', 'native']]);
    f.monitor.configure('chat', { url });
    assert.deepEqual(await f.handlers.get('prMonitor:restack')({ sender: f.sender }, 'chat', url, parent.url), {
      base: 'main',
      parent: parent.url,
    });
    assert.ok(calls.some((a) => a[1] === 'edit' && a.at(-1) === 'main'));
    assert.equal(f.monitor.snapshot('chat')!.pr.baseRefName, 'main');
    assert.throws(
      () => f.handlers.get('prMonitor:restack')({ sender: { isDestroyed: () => false } }, 'chat', url, parent.url),
      /Unknown app window/,
    );
    // an agent's call, on every harness's chat, does the same through restack_pull_request
    child.baseRefName = 'parent';
    const ctx = { chatId: 'chat', segmentId: f.controller.ref('chat').key };
    assert.equal((await f.tools.get('restack_pull_request').handler({ url, parentUrl: parent.url }, ctx)).base, 'main');
  } finally {
    f.cleanup();
  }
});

test('a code host whose stacker cannot restack says so instead of guessing', async () => {
  const f = prMonitorFixture();
  try {
    const gitlab = 'https://gitlab.com/g/p/-/merge_requests/3';
    selectSegment(f.controller, f.chats, 'chat', [['codex', 'native']]);
    f.monitor.configure('chat', { url: gitlab });
    await assert.rejects(
      f.handlers.get('prMonitor:restack')({ sender: f.sender }, 'chat', gitlab),
      /Restacking isn’t supported for GitLab yet/,
    );
  } finally {
    f.cleanup();
  }
});
