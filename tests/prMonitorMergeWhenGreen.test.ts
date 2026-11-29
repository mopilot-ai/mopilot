// The user's Merge when green (electron/session/prMonitor.cjs): it merges exactly the head the user chose once it is green, waits while checks run, turns itself off on new commits or any outcome, and an agent can't set it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PrMonitor } from '../electron/session/prMonitor.cjs';

const url = 'https://github.com/o/r/pull/1';
const HEAD = 'a'.repeat(40);
const green = (over: Record<string, unknown> = {}) => ({
  state: 'OPEN',
  head: HEAD,
  checksPassed: true,
  checks: 3,
  failed: 0,
  pending: 0,
  mergeable: 'MERGEABLE',
  mergeState: 'CLEAN',
  events: [],
  parents: [],
  ...over,
});
function fixture(read: () => any, merge: (...a: any[]) => any = async () => ({ status: 'merged', method: 'SQUASH' })) {
  const merges: any[] = [];
  const o = {
    load: () => [],
    save: () => {},
    exists: () => true,
    scope: () => 's',
    read: async () => read(),
    blocked: async () => null,
    deliver: async () => ({ started: true }),
    changed: () => {},
    merge: async (...a: any[]) => (merges.push(a.slice(0, 3)), merge(...a)),
  };
  const monitor = new PrMonitor(o);
  monitor.configure('chat', { url });
  return { monitor, merges };
}

test('a green head the user chose is merged once, pinned to that head, and the switch turns off', async () => {
  const f = fixture(() => green());
  f.monitor.configure('chat', { mergeWhenGreen: HEAD });
  assert.equal(f.monitor.snapshot('chat')!.mergeWhenGreen, HEAD);
  await f.monitor.refresh('chat');
  assert.deepEqual(f.merges, [[url, HEAD, 'chat']]);
  assert.equal(f.monitor.snapshot('chat')!.mergeWhenGreen, null);
  assert.equal(f.monitor.snapshot('chat')!.message, 'Merged when green');
  await f.monitor.refresh('chat');
  assert.equal(f.merges.length, 1, 'never twice');
});

test('while anything blocks the merge it waits, keeps the head and says why, by the Merge button’s own gate', async () => {
  for (const [over, why] of [
    [{ pending: 2 }, /2 checks are still running/],
    [{ failed: 1 }, /1 check is failing/],
    [{ mergeable: 'CONFLICTING' }, /merge conflicts/],
    [{ mergeState: 'DRAFT' }, /is a draft/],
    [{ mergeState: 'BLOCKED' }, /required review or check is missing/],
    [{ mergeState: 'BEHIND' }, /behind its base/],
    [{ mergeState: 'UNKNOWN', mergeable: 'UNKNOWN' }, /still working out/],
    [{ checks: 0 }, /no checks have run on this commit/],
    [{ landing: true }, /already queued to merge on GitHub/],
    // a queue armed on red checks never lands: the reason shown is the check, not the queue
    [{ landing: true, failed: 1 }, /1 check is failing/],
  ] as const) {
    const f = fixture(() => green(over));
    f.monitor.configure('chat', { mergeWhenGreen: HEAD });
    await f.monitor.refresh('chat');
    assert.equal(f.merges.length, 0);
    assert.equal(f.monitor.snapshot('chat')!.mergeWhenGreen, HEAD);
    assert.match(f.monitor.snapshot('chat')!.message!, /^Merge when green waits: /);
    assert.match(f.monitor.snapshot('chat')!.message!, why);
  }
});

test('skipped or neutral checks are green: the gate, not "every check succeeded", decides', async () => {
  const f = fixture(() => green({ checksPassed: false }));
  f.monitor.configure('chat', { mergeWhenGreen: HEAD });
  await f.monitor.refresh('chat');
  assert.equal(f.merges.length, 1);
});

test('a stopped merge stays off even when Auto-fix acts in the same read, and nothing else acts on that read', async () => {
  const delivered: any[] = [];
  const o: any = {
    load: () => [],
    save: () => {},
    exists: () => true,
    scope: () => 's',
    read: async () => green({ events: [{ key: 'review', text: 'New review feedback' }] }),
    blocked: async () => null,
    deliver: async (...a: any[]) => (delivered.push(a), { started: true }),
    changed: () => {},
    merge: async () => ({ status: 'refused', reason: 'protected', text: 'review required' }),
  };
  const m = new PrMonitor(o);
  m.configure('chat', { url, autoFix: true, mergeWhenGreen: HEAD });
  await m.refresh('chat');
  assert.equal(m.snapshot('chat')!.mergeWhenGreen, null);
  assert.equal(delivered.length, 0, 'no Auto-fix on what the read saw before the merge');
  o.merge = async () => {
    throw new Error('must not merge again');
  };
  await m.refresh('chat', true);
  assert.equal(m.snapshot('chat')!.mergeWhenGreen, null, 'the next read does not bring it back');
  assert.equal(delivered.length, 1, 'Auto-fix goes on as usual once the switch is off');
});

test('new commits turn it off rather than merging a head the user did not choose', async () => {
  const f = fixture(() => green({ head: 'b'.repeat(40) }));
  f.monitor.configure('chat', { mergeWhenGreen: HEAD });
  await f.monitor.refresh('chat');
  assert.equal(f.merges.length, 0);
  assert.equal(f.monitor.snapshot('chat')!.mergeWhenGreen, null);
  assert.match(f.monitor.snapshot('chat')!.message!, /new commits/);
});

test('a PR merged or closed elsewhere turns it off with its state', async () => {
  for (const [state, message] of [
    ['MERGED', 'Merged'],
    ['CLOSED', 'PR closed'],
  ]) {
    const f = fixture(() => green({ state }));
    f.monitor.configure('chat', { mergeWhenGreen: HEAD });
    await f.monitor.refresh('chat');
    assert.equal(f.merges.length, 0);
    assert.equal(f.monitor.snapshot('chat')!.mergeWhenGreen, null);
    assert.equal(f.monitor.snapshot('chat')!.message, message);
  }
});

test("the merge's other outcomes are said, and turn it off", async () => {
  const queued = fixture(
    () => green(),
    async () => ({ status: 'accepted', text: 'GitHub accepted the merge (a merge queue).' }),
  );
  queued.monitor.configure('chat', { mergeWhenGreen: HEAD });
  await queued.monitor.refresh('chat');
  assert.equal(queued.monitor.snapshot('chat')!.message, 'GitHub accepted the merge (a merge queue).');
  assert.equal(queued.monitor.snapshot('chat')!.mergeWhenGreen, null);
  const refused = fixture(
    () => green(),
    async () => ({ status: 'refused', reason: 'protected', text: 'GitHub refused the merge: review required' }),
  );
  refused.monitor.configure('chat', { mergeWhenGreen: HEAD });
  await refused.monitor.refresh('chat');
  assert.equal(refused.monitor.snapshot('chat')!.message, 'Merge when green stopped: GitHub refused the merge: review required');
});

test('a context change while merging leaves the switch as it is', async () => {
  let release!: (v: any) => void;
  const f = fixture(
    () => green(),
    () => new Promise((r) => (release = r)),
  );
  f.monitor.configure('chat', { mergeWhenGreen: HEAD });
  const polling = f.monitor.refresh('chat');
  await new Promise((r) => setImmediate(r));
  f.monitor.configure('chat', { autoFix: true });
  release({ status: 'merged', method: 'MERGE' });
  await polling;
  assert.equal(f.monitor.snapshot('chat')!.mergeWhenGreen, HEAD, 'the retired read changed nothing');
});

test('it is kept across settings edits and restarts, dropped for another PR, and validated', () => {
  let rows: any[] = [];
  const o: any = {
    load: () => rows,
    save: (r: any[]) => (rows = structuredClone(r)),
    exists: () => true,
    scope: () => 's',
    read: async () => green(),
    blocked: async () => null,
    deliver: async () => ({ started: true }),
    changed: () => {},
    merge: async () => ({ status: 'merged' }),
  };
  const m = new PrMonitor(o);
  m.configure('chat', { url, mergeWhenGreen: HEAD });
  m.configure('chat', { autoFix: true });
  assert.equal(m.snapshot('chat')!.mergeWhenGreen, HEAD);
  assert.equal(new PrMonitor(o).snapshot('chat')!.mergeWhenGreen, HEAD, 'after a restart');
  m.configure('chat', { url: url.replace('/1', '/2') });
  assert.equal(m.snapshot('chat')!.mergeWhenGreen, null, 'another PR starts without it');
  assert.throws(() => m.configure('chat', { mergeWhenGreen: 'not a sha' }), /Invalid Merge when green/);
  assert.throws(() => m.configure('chat', { mergeWhenGreen: 7 }), /Invalid Merge when green/);
  rows = [{ ...rows[0], mergeWhenGreen: 'zzz' }];
  assert.throws(() => new PrMonitor(o).snapshot('chat'), /Invalid PR monitor store/);
});
