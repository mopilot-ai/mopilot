// The local count in main's usage service (electron/harness/planUsage/index.cjs): read beside the plan on the same
// schedule, a failed count keeping the last figures, and gone with a harness that signs out or can't say.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { BasicUsageService } = require('../electron/harness/planUsage/index.cjs');

const HOUR = 3_600_000;
/** The count is not waited for: let it land. */
const landed = () => new Promise((resolve) => setImmediate(resolve));
const counted = (tokens: number) => ({ state: 'success', days: 30, tokens, costUsd: null });

function service(readings: any[], { plan = true } = {}) {
  const t = { now: Date.parse('2026-12-04T12:00:00Z') };
  const list = [{ id: 'opencode', state: 'admitted', bin: '/bin/opencode' }];
  const contexts: any[] = [];
  const changes: any[] = [];
  const s = new BasicUsageService({
    list: () => list,
    env: () => ({}),
    home: '/h',
    fetch: 'fetch',
    run: 'run',
    now: () => t.now,
    readers: () => (plan ? { read: async () => ({ state: 'unavailable', reason: 'No plan' }) } : null),
    localReaders: () => ({
      read: async (ctx: any) => {
        contexts.push(ctx);
        const r = readings.shift();
        if (r.throws) throw r.throws;
        return r;
      },
    }),
    onChange: (p: any) => changes.push(p),
  });
  return { s, t, list, contexts, changes };
}

test('a count is kept beside the plan, with when it was made', async () => {
  const { s, t, contexts, changes } = service([counted(10)]);
  assert.equal((await s.refresh('opencode', 'surface')).fetchState, 'unavailable');
  await landed();
  assert.deepEqual(s.payload().local, { opencode: { days: 30, tokens: 10, costUsd: null, at: t.now } });
  assert.equal(contexts[0].bin, '/bin/opencode');
  assert.equal(changes.at(-1).local.opencode.tokens, 10);
});

test('a failed or thrown count keeps the last figures; a harness that can no longer say drops them', async () => {
  const { s, t } = service([
    counted(10),
    { state: 'error', reason: 'x' },
    { throws: new Error('boom') },
    { state: 'unavailable', reason: 'old' },
  ]);
  await s.refresh('opencode', 'now');
  await landed();
  const at = t.now;
  for (let i = 0; i < 2; i++) {
    t.now += 2 * HOUR;
    await s.refresh('opencode', 'now');
    await landed();
    assert.deepEqual(s.payload().local.opencode, { days: 30, tokens: 10, costUsd: null, at });
  }
  t.now += 2 * HOUR;
  await s.refresh('opencode', 'now');
  await landed();
  assert.deepEqual(s.payload().local, {});
});

test('a harness with only a local count is readable and has no plan entry; signing out drops the count', async () => {
  const { s, list } = service([counted(7)], { plan: false });
  assert.deepEqual(s.readable(), ['opencode']);
  assert.equal(await s.refresh('opencode', 'surface'), null);
  await landed();
  assert.equal(s.payload().local.opencode.tokens, 7);
  list[0].state = 'signin';
  assert.deepEqual(s.payload().local, {});
});

test('a plan read waits for no count, and a count begun before a sign-out is dropped even after signing in again', async () => {
  const answers: ((r: unknown) => void)[] = [];
  const list = [{ id: 'opencode', state: 'admitted', bin: '/bin/opencode' }];
  const s = new BasicUsageService({
    list: () => list,
    env: () => ({}),
    home: '/h',
    fetch: 'fetch',
    run: 'run',
    readers: () => ({ read: async () => ({ state: 'unavailable', reason: 'No plan' }) }),
    localReaders: () => ({ read: () => new Promise((resolve) => answers.push(resolve)) }),
  });
  assert.equal((await s.refresh('opencode', 'surface')).fetchState, 'unavailable');
  list[0].state = 'signin';
  s.payload();
  list[0].state = 'admitted';
  answers[0](counted(99));
  await landed();
  assert.deepEqual(s.payload().local, {});
  // signed out while it counts, with nothing asking in between
  await s.refresh('opencode', 'now');
  list[0].state = 'signin';
  answers[1](counted(98));
  await landed();
  list[0].state = 'admitted';
  assert.deepEqual(s.payload().local, {});
});

test('a count that cannot be kept is noted, never thrown at whoever asked', async () => {
  const { s } = service([counted(1)], { plan: false });
  s.o.onChange = (p: any) => {
    if (p.local.opencode) throw new Error('window gone');
  };
  assert.equal(await s.refresh('opencode', 'surface'), null);
  await landed();
});
