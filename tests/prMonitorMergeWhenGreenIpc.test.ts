// Merge when green in main's PR monitor wiring (electron/app/ipc/prMonitor.cjs): the user's configure sets it, the agent's tool can't, and its merge goes through the provider's gated merge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectSegment } from './support/controller/fixture.ts';
import { prMonitorFixture } from './support/pr-monitor-fixture.ts';

const url = 'https://github.com/o/r/pull/1';
test("Merge when green merges through the provider's gated merge, and an agent's call can't set it", async () => {
  const f = prMonitorFixture();
  try {
    selectSegment(f.controller, f.chats, 'chat', [['codex', 'native']]);
    const ctx = { chatId: 'chat', segmentId: f.controller.ref('chat').key };
    const head = 'a'.repeat(40);
    // the agent's set_pr_monitor drops it; the user's configure keeps it
    f.tools.get('set_pr_monitor').handler({ url, mergeWhenGreen: head }, ctx);
    assert.equal(f.monitor.snapshot('chat')!.mergeWhenGreen, null);
    f.handlers.get('prMonitor:configure')({ sender: f.sender }, 'chat', { mergeWhenGreen: head });
    assert.equal(f.monitor.snapshot('chat')!.mergeWhenGreen, head);
    // the provider's merge re-reads the PR first: the head GitHub shows is not the one chosen, so nothing merges
    const merged = await (f.monitor as any).o.merge(url, head, 'chat', () => true);
    assert.equal(merged.status, 'refused');
    assert.equal(merged.reason, 'head_moved');
    f.live.peerRuntime.projectOf = async () => null;
    assert.deepEqual(await (f.monitor as any).o.merge(url, head, 'chat', () => true), {
      status: 'refused',
      reason: 'no_folder',
      text: 'The chat has no working folder.',
    });
  } finally {
    f.cleanup();
  }
});
