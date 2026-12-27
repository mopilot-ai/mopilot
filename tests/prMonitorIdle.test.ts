// The sweep's cost (electron/session/prRest.cjs): archived chats and done pull requests are not asked about every minute, and nothing shown goes stale for it.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { PrMonitor } from '../electron/session/prMonitor.cjs';
import { selectSegment } from './support/controller/fixture.ts';
import { prMonitorFixture } from './support/pr-monitor-fixture.ts';
import { waitFor } from './support/waitFor.ts';

const START = Date.UTC(2026, 0, 1);
const url = (n: number) => `https://github.com/o/r/pull/${n}`;
const row = (chatId: string, n: number, extra: Record<string, unknown> = {}) => ({
  chatId,
  url: url(n),
  autoFix: false,
  addressComments: false,
  seen: [] as string[],
  claim: null as string | null,
  ...extra,
});

/** A store on a mocked clock: `states` by PR address, `archived` by chat; `launch` is a new process over the same disk. */
function world(rows: any[]) {
  mock.timers.enable({ apis: ['Date'], now: START });
  const w = {
    disk: rows as any[],
    saves: 0,
    reads: [] as string[],
    changed: [] as string[],
    states: new Map<string, string>(),
    archived: new Set<string>(),
    gone: new Set<string>(),
    fail: '',
    launch: () =>
      new PrMonitor({
        load: () => structuredClone(w.disk),
        save: (next: any[]) => {
          w.saves++;
          w.disk = structuredClone(next);
        },
        exists: (id: string) => !w.gone.has(id),
        archived: (id: string) => w.archived.has(id),
        hasFolder: async () => true,
        session: (id: string) => id,
        scope: () => 'scope',
        read: async (address: string) => {
          w.reads.push(address);
          if (w.fail) throw new Error(w.fail);
          return { state: w.states.get(address) ?? 'OPEN', events: [{ key: 'k', text: 'failed' }], title: 'A change' };
        },
        blocked: async () => 'chat busy',
        changed: (id: string) => w.changed.push(id),
      }),
    /** The sweeps of `minutes`, and how many reads they made. */
    sweep: async (monitor: any, minutes: number) => {
      w.reads.length = 0;
      for (let i = 0; i < minutes; i++) {
        mock.timers.tick(60_000);
        await monitor.tick();
      }
      return w.reads.length;
    },
  };
  return w;
}
test.afterEach(() => mock.timers.reset());

test('an hour of sweeps over 357 rows reads only what can still change', async () => {
  // 240 rows on archived chats; of them and of the rest, a third each open, merged and closed
  const rows = Array.from({ length: 357 }, (_, i) => row(`c${i}`, i + 1));
  const w = world(rows);
  rows.forEach((r, i) => w.states.set(r.url, ['OPEN', 'MERGED', 'CLOSED'][i % 3]));
  for (let i = 0; i < 240; i++) w.archived.add(`c${i}`);
  const first = await w.sweep(w.launch(), 60);
  const second = w.launch();
  w.reads.length = 0;
  await second.tick();
  const launch = w.reads.length;
  const hour = await w.sweep(second, 60);
  console.log(`# GitHub reads: first hour ${first}, a new launch's first sweep ${launch}, the hour after ${hour}`);
  // 39 open rows of live chats each minute, the 39 closed ones once an hour, the 39 merged ones once ever
  assert.equal(launch, 39);
  assert.equal(hour, 39 * 60 + 39);
  assert.equal(first, 117 + 39 * 59);
});

test('a row with something owed is read although its chat is archived', async () => {
  const w = world([
    row('plain', 1),
    row('green', 2, { mergeWhenGreen: 'abcdef1' }),
    row('claimed', 3, { claim: 'x' }),
    row('follow', 4, { continuation: { when: 'merged', message: 'go' } }),
    row('gone', 5),
  ]);
  for (const id of ['plain', 'green', 'claimed', 'follow']) w.archived.add(id);
  w.gone.add('gone');
  const monitor = w.launch();
  await monitor.tick();
  assert.deepEqual(w.reads.sort(), [url(2), url(3), url(4)]);
});

test('taking a chat out of the archive reads it at once, and only then', async () => {
  const w = world([row('a', 1), row('b', 2)]);
  w.archived.add('a');
  const monitor = w.launch();
  await monitor.tick();
  w.reads.length = 0;
  await monitor.chatChanged('a');
  await monitor.chatChanged('b');
  assert.deepEqual(w.reads, []);
  w.archived.delete('a');
  await monitor.chatChanged('a');
  assert.deepEqual(w.reads, [url(1)]);
  await monitor.chatChanged('a');
  assert.deepEqual(w.reads, [url(1)]);
  monitor.dispose();
  assert.equal(monitor.chatChanged('a'), undefined);
  assert.equal(monitor.wanted('a'), undefined);
});

test('a closed pull request rests from the sweep, and somebody looking at its chat finds it open again', async () => {
  const w = world([row('a', 1)]);
  w.states.set(url(1), 'CLOSED');
  const monitor = w.launch();
  await monitor.tick();
  mock.timers.tick(60_000);
  await monitor.tick();
  assert.equal(w.reads.length, 1, 'the sweep lets it rest');
  w.states.set(url(1), 'OPEN');
  await monitor.wanted('a');
  assert.equal(monitor.snapshot('a').pr.state, 'OPEN');
  // open again it is the sweep's, however often somebody looks
  await monitor.wanted('a');
  mock.timers.tick(60_000);
  await monitor.wanted('a');
  assert.equal(w.reads.length, 2);
  await monitor.tick();
  assert.equal(w.reads.length, 3);
});

test('an archived chat somebody looks at is read, at most once a minute, and a merged one never again', async () => {
  const w = world([row('a', 1), row('m', 2), row('live', 3)]);
  w.states.set(url(2), 'MERGED');
  w.archived.add('a').add('m');
  const monitor = w.launch();
  await monitor.wanted('a');
  await monitor.wanted('a');
  assert.deepEqual(w.reads, [url(1)]);
  assert.equal(monitor.snapshot('a').pr.title, 'A change');
  assert.deepEqual(w.changed, ['a']);
  mock.timers.tick(60_000);
  await monitor.wanted('a');
  assert.equal(w.reads.length, 2);
  assert.deepEqual(w.changed, ['a'], 'the same answer tells nobody');
  // a clock set back does not hold the next look off until it has caught up
  mock.timers.setTime(START - 86_400_000);
  await monitor.wanted('a');
  assert.equal(w.reads.length, 3);
  w.reads.pop();
  mock.timers.setTime(START + 60_000);
  await monitor.wanted('m');
  mock.timers.tick(60_000);
  await monitor.wanted('m');
  // a live chat's row is the sweep's, an unknown or deleted chat's is nobody's
  await monitor.wanted('live');
  await monitor.wanted('nobody');
  w.gone.add('a');
  await monitor.wanted('a');
  assert.equal(w.reads.length, 3);
  // out of the archive, a merged one stays as it was read
  w.archived.delete('m');
  await monitor.tick();
  w.archived.add('m');
  await monitor.tick();
  w.archived.delete('m');
  w.reads.length = 0;
  await monitor.chatChanged('m');
  assert.deepEqual(w.reads, []);
});

test('a done pull request is kept across launches: merged for good, closed for an hour', async () => {
  const w = world([row('m', 1), row('c', 2)]);
  w.states.set(url(1), 'MERGED').set(url(2), 'CLOSED');
  await w.launch().tick();
  const saves = w.saves;
  const next = w.launch();
  assert.equal(next.snapshot('m').message, 'PR merged');
  assert.equal(next.snapshot('c').pr.state, 'CLOSED');
  assert.equal(next.snapshot('m').pr.title, 'A change');
  assert.equal('last' in next.snapshot('m'), false);
  assert.equal(await w.sweep(next, 59), 0);
  assert.equal(await w.sweep(next, 1), 1);
  assert.equal(w.saves, saves + 1, 'the closed row notes when it was read');
  // a person's Refresh reads either at once, and an unchanged merged answer is not written again
  w.reads.length = 0;
  await next.refresh('m');
  await next.refresh('c');
  assert.equal(w.reads.length, 2);
  assert.equal(w.saves, saves + 2);
  // reopened: the open answer forgets the kept one
  w.states.set(url(2), 'OPEN');
  await next.refresh('c');
  assert.equal(w.disk.find((r) => r.chatId === 'c').last, undefined);
  assert.equal(w.launch().snapshot('c').pr, undefined);
});

test('another address, a setting, Retry and a finished turn read a done one at once', async () => {
  const w = world([row('c', 2)]);
  w.states.set(url(2), 'CLOSED');
  const monitor = w.launch();
  await monitor.tick();
  w.reads.length = 0;
  await monitor.afterTurn('c', true);
  assert.deepEqual(w.reads, [url(2)]);
  monitor.configure('c', { autoFix: true });
  assert.equal(w.disk[0].last, undefined);
  assert.equal(await w.sweep(monitor, 1), 1);
  monitor.configure('c', { url: url(9) });
  assert.equal(w.launch().snapshot('c').pr, undefined);
  assert.equal(await w.sweep(monitor, 1), 1);
});

test('a kept answer that fails to read is read every minute until it succeeds', async () => {
  const w = world([row('c', 2)]);
  w.states.set(url(2), 'CLOSED');
  const monitor = w.launch();
  await monitor.tick();
  w.fail = 'offline';
  await monitor.refresh('c');
  assert.equal(await w.sweep(monitor, 3), 3);
  assert.equal(monitor.snapshot('c').pr.state, 'CLOSED');
  w.fail = '';
  assert.equal(await w.sweep(monitor, 3), 1);
});

test('a clock set back does not keep a closed one resting, and a damaged kept answer is read again', async () => {
  const last = { pr: { state: 'CLOSED', events: [] }, message: 'PR closed', at: START + 10 * 3600_000 };
  const w = world([
    row('future', 1, { last }),
    row('a', 2, { last: { ...last, pr: { state: 'OPEN' } } }),
    row('b', 3, { last: { ...last, at: 'x' } }),
    row('c', 4, { last: { ...last, message: 1 } }),
    row('d', 5, { last: {} }),
  ]);
  const monitor = w.launch();
  assert.equal(monitor.snapshot('a').pr, undefined);
  await monitor.tick();
  assert.equal(w.reads.length, 5);
});

test('the sweep tells windows only what differs, and a person asking always hears', async () => {
  const w = world([row('a', 1)]);
  const monitor = w.launch();
  await monitor.tick();
  await monitor.tick();
  assert.deepEqual(w.changed, ['a']);
  await monitor.refresh('a');
  assert.deepEqual(w.changed, ['a', 'a']);
  // Refresh pressed while the sweep's read runs joins it, and hears
  const sweep = monitor.tick();
  const asked = monitor.refresh('a');
  await Promise.all([sweep, asked]);
  assert.deepEqual(w.changed, ['a', 'a', 'a']);
  w.states.set(url(1), 'MERGED');
  await monitor.tick();
  assert.equal(w.changed.length, 4);
});

test('main wires the archive: a chat out of it, or one the inbox looks at, is read at once', async () => {
  const f = prMonitorFixture();
  try {
    selectSegment(f.controller, f.chats, 'chat', [['codex', 'native']]);
    f.monitor.configure('chat', { url: url(1) });
    f.chats.patchMeta('chat', { archived: 1 });
    await f.timer();
    assert.equal(f.deps.ran, 0);
    assert.ok(f.handlers.get('prMonitor:snapshot')({ sender: f.sender }, 'chat'));
    await waitFor(() => f.monitor.snapshot('chat')!.pr, 'the read for the inbox');
    const ran = f.deps.ran;
    f.chats.patchMeta('chat', { archived: null });
    await waitFor(() => f.deps.ran > ran, 'the read on leaving the archive');
  } finally {
    f.cleanup();
  }
});
