// The PR monitor for a chat that runs on another machine: the agent binds it through the relayed tool, the PR is read and merged by its link from a folder of this Mac (GitHub only, the chat's folder being on the machine), a follow-up goes to the machine's send route and never starts a turn here, and a machine chat that is busy, moving or not yet sent to waits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { selectSegment } from './support/controller/fixture.ts';
import { prMonitorFixture } from './support/pr-monitor-fixture.ts';

const require = createRequire(import.meta.url);
const { machineMonitor, NOT_BY_LINK } = require('../electron/host/prMonitorMachine.cjs');
const url = 'https://github.com/o/r/pull/1';
const CHAT = 'acp:host-claude:chat';

/** A PR monitor fixture whose chat CHAT runs on machine `hostId`, with its send route recorded. */
function onMachine(hostId = 'ssh:box') {
  const f = prMonitorFixture();
  selectSegment(f.controller, f.chats, CHAT, [['acp:host-claude', 'chat']]);
  const route = {
    sends: [] as any[][],
    pending: false,
    moving: false,
    receipt: { action: 'started' } as any,
    owns: (id: string) => id === CHAT,
    send: async (id: string, item: any) => (route.sends.push([id, item]), route.receipt),
    hasPending: () => route.pending,
  };
  f.live.remoteSend = () => ({ ...route, moving: () => route.moving });
  f.live.hostOwnership = { get: () => ({ hostId, epoch: 2 }) };
  const folders: unknown[] = [];
  const prior = f.deps.github;
  f.deps.github = async (cmd: string, args: string[], o: any) => (folders.push(o?.cwd), prior(cmd, args, o));
  return { f, route, folders };
}
const merged = (f: any) => {
  const prior = f.deps.github;
  f.deps.github = async (...args: any[]) => {
    const reply = await prior(...args);
    const body = JSON.parse(reply.stdout);
    if (body.state) body.state = 'MERGED';
    return { ...reply, stdout: JSON.stringify(body) };
  };
};

test('a machine chat binds its monitor, reads the PR from this Mac’s folder, and its continuation goes to the machine', async () => {
  const { f, route, folders } = onMachine();
  try {
    merged(f);
    const ctx = { chatId: CHAT, segmentId: f.controller.ref(CHAT).key };
    f.tools.get('set_pr_monitor').handler({ url, continuation: { when: 'merged', message: 'Report the merge.' } }, ctx);
    await f.monitor.refresh(CHAT);
    // the chat's folder is on the machine: GitHub is asked by the link from this Mac's folder
    assert.ok(folders.length > 0);
    assert.ok(folders.every((cwd) => cwd === f.dir));
    // the follow-up goes to the machine, never a turn here
    assert.equal(f.execs.length, 0);
    assert.equal(route.sends.length, 1);
    assert.equal(route.sends[0][0], CHAT);
    assert.match(route.sends[0][1].text, /Report the merge\./);
    assert.equal(f.monitor.snapshot(CHAT).wakePending, true);
    assert.equal(f.monitor.snapshot(CHAT).message, 'Continuation started');
  } finally {
    f.cleanup();
  }
});

test('a follow-up the machine route could not keep waits for Retry; one kept for an offline machine is owed to it', async () => {
  for (const [receipt, owed] of [
    [{ action: 'failed', error: 'This message could not be saved, so it was not sent.' }, false],
    [{ action: 'queued', id: 'k' }, true],
  ] as const) {
    const { f, route } = onMachine();
    try {
      merged(f);
      route.receipt = receipt;
      f.monitor.configure(CHAT, { url, continuation: { when: 'merged', message: 'Report the merge.' } });
      await f.monitor.refresh(CHAT);
      assert.equal(f.monitor.snapshot(CHAT).wakePending, owed);
      if (!owed) assert.equal(f.monitor.snapshot(CHAT).error, receipt.error);
      assert.equal(route.sends.length, 1);
      assert.equal(f.execs.length, 0);
    } finally {
      f.cleanup();
    }
  }
});

test('a machine chat with a message still waiting for it, or moving between machines, gets no follow-up yet', async () => {
  const { f, route } = onMachine();
  try {
    merged(f);
    f.monitor.configure(CHAT, { url, continuation: { when: 'merged', message: 'Report the merge.' } });
    route.pending = true;
    await f.monitor.refresh(CHAT);
    assert.match(f.monitor.snapshot(CHAT).message, /chat busy/);
    route.pending = false;
    route.moving = true;
    await f.monitor.refresh(CHAT, true);
    assert.match(f.monitor.snapshot(CHAT).message, /moving to another machine/);
    assert.equal(route.sends.length, 0);
  } finally {
    f.cleanup();
  }
});

test('another code host than GitHub is refused for a machine chat: reading it, and merging it', async () => {
  const { f } = onMachine();
  try {
    const gitlab = 'https://gitlab.com/o/r/-/merge_requests/1';
    f.monitor.configure(CHAT, { url: gitlab });
    await f.monitor.refresh(CHAT);
    assert.equal(f.monitor.snapshot(CHAT).error, NOT_BY_LINK);
    assert.deepEqual(await f.monitor.o.merge(gitlab, 'head', CHAT, () => true), {
      status: 'refused',
      reason: 'unsupported_host',
      text: NOT_BY_LINK,
    });
    // GitHub merges by the link from this Mac's folder
    const calls: any[] = [];
    f.deps.github = async (_cmd: string, args: string[], o: any) => (calls.push(o?.cwd), { ok: false, stdout: '', stderr: 'no' });
    await f.monitor.o.merge(url, 'abc1234', CHAT, () => true).catch(() => undefined);
    assert.ok(calls.length > 0 && calls.every((cwd) => cwd === f.dir));
  } finally {
    f.cleanup();
  }
});

test('a machine chat’s monitor context names its machine, epoch and agent; a chat here keeps its own', async () => {
  const { f } = onMachine();
  try {
    selectSegment(f.controller, f.chats, 'here', [['codex', 'native-here']]);
    const before = f.monitor.o.scope(CHAT);
    assert.match(before, /"ssh:box",2,null\]\]$/);
    f.chats.patchMeta(CHAT, { config: { hostAgent: 'acp:host-codex' } });
    assert.notEqual(f.monitor.o.scope(CHAT), before);
    assert.match(f.monitor.o.scope('here'), /,null\]$/);
  } finally {
    f.cleanup();
  }
});

test('a chat on the Host that runs on this Mac reads in its own folder, which is here, and any code host; its follow-up still goes through the Host', async () => {
  const { f, route, folders } = onMachine('this-mac-host');
  try {
    merged(f);
    f.monitor.configure(CHAT, { url, continuation: { when: 'merged', message: 'Report the merge.' } });
    await f.monitor.refresh(CHAT);
    assert.ok(folders.length > 0 && folders.every((cwd) => cwd === '/work'));
    assert.equal(route.sends.length, 1);
    assert.equal(f.execs.length, 0);
    const gitlab = 'https://gitlab.com/o/r/-/merge_requests/1';
    f.monitor.configure(CHAT, { url: gitlab });
    await f.monitor.refresh(CHAT);
    assert.notEqual(f.monitor.snapshot(CHAT).error, NOT_BY_LINK);
  } finally {
    f.cleanup();
  }
});

test('the machine part of the monitor: owned chats, the GitHub-only folder, why it waits, and delivery', async () => {
  const sends: any[] = [];
  let receipt: any = { action: 'started' };
  const route = {
    owns: (id: string) => id === 'm',
    send: async (id: string, item: any) => (sends.push([id, item]), receipt),
    hasPending: () => false,
    moving: () => false,
  };
  const m = machineMonitor({ remoteSend: () => route, hostOwnership: { get: () => ({ hostId: 'ssh:box' }) } }, () => '/Users/me');
  assert.equal(m.owns('m'), true);
  assert.equal(m.away('m'), true);
  assert.equal(m.owns('here'), false);
  assert.equal(m.away('here'), false);
  assert.equal(machineMonitor({ hostOwnership: { get: () => ({ hostId: 'ssh:box' }) } }, () => '/x').owns('m'), false);
  assert.equal(m.folder({ id: 'github' }), '/Users/me');
  assert.throws(() => m.folder({ id: 'gitlab' }), { message: NOT_BY_LINK });
  assert.equal(m.reads({ id: 'gitea' }), false);
  assert.equal(m.busy('here'), null);
  assert.equal(m.busy('m'), null);
  assert.deepEqual(await m.deliver('m', { text: 'go' }), { started: true });
  receipt = { action: 'failed', error: 'not kept' };
  assert.deepEqual(await m.deliver('m', { text: 'go' }), { started: false, error: 'not kept' });
  receipt = undefined;
  assert.deepEqual(await m.deliver('m', { text: 'go' }), { started: true });
  assert.deepEqual(await m.deliver('here', { text: 'go' }), { started: false, error: 'The chat no longer runs on another machine' });
  assert.equal(sends.length, 3);
});

test('the minute’s sweep reads a machine chat without looking for its folder on this Mac', async () => {
  const { f, folders } = onMachine();
  try {
    f.live.peerRuntime.projectOf = async () => assert.fail('its folder is on the machine');
    f.monitor.configure(CHAT, { url });
    await f.monitor.tick();
    assert.equal(f.monitor.snapshot(CHAT).error, null);
    assert.ok(folders.length > 0 && folders.every((cwd) => cwd === f.dir));
  } finally {
    f.cleanup();
  }
});
