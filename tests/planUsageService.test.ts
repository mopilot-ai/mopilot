// Main's basic-tier plan usage service (electron/harness/planUsage/index.cjs): readers found by name, reads on the shared
// schedule, a failed read keeping the last good windows, a quota notice's reset, and what the identity registry reads.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { BasicUsageService, readerFor, TICK_MS } = require('../electron/harness/planUsage/index.cjs');
const { UsageRequestError } = require('../electron/harness/planUsage/common.cjs');
const { installClock } = require('../electron/platform/ports/clock.cjs');
const MIN = 60_000;
const NOW = Date.parse('2026-11-29T12:00:00Z');

test("a reader is the harness's own file here; another id, or one of the shared files, has none", () => {
  assert.equal(typeof readerFor('kimi')?.read, 'function');
  assert.equal(typeof readerFor('muse')?.read, 'function');
  assert.equal(typeof readerFor('antigravity')?.read, 'function');
  assert.equal(typeof readerFor('cursor')?.read, 'function');
  assert.equal(readerFor('gemini'), null);
  assert.equal(readerFor('common'), null);
  assert.equal(readerFor('index'), null);
  assert.equal(readerFor('../x'), null);
  const broken = () => {
    throw Object.assign(new Error('Cannot find module ./dep.cjs'), { code: 'MODULE_NOT_FOUND' });
  };
  assert.throws(() => readerFor('x', broken), /dep\.cjs/);
  // a reader whose own dependency is missing is a fault, though its name is in the require stack
  const dependency = () => {
    throw Object.assign(new Error("Cannot find module 'smol-toml'\nRequire stack:\n- /app/planUsage/x.cjs"), { code: 'MODULE_NOT_FOUND' });
  };
  assert.throws(() => readerFor('x', dependency), /smol-toml/);
  const none = () => {
    throw Object.assign(new Error("Cannot find module './x.cjs'\nRequire stack:\n- /app/planUsage/index.cjs"), {
      code: 'MODULE_NOT_FOUND',
    });
  };
  assert.equal(readerFor('x', none), null);
  assert.throws(
    () =>
      readerFor('x', () => {
        throw new SyntaxError('bad');
      }),
    SyntaxError,
  );
});

function service(o: { readings?: any[]; list?: any[]; readers?: (id: string) => any } = {}) {
  const t = { now: NOW };
  const readings = o.readings ?? [];
  const contexts: any[] = [];
  const changes: any[] = [];
  const reader = {
    read: async (ctx: any) => {
      contexts.push(ctx);
      const r = readings.shift();
      if (r && 'throws' in r) throw r.throws;
      return r;
    },
  };
  const s = new BasicUsageService({
    list: () =>
      o.list ?? [
        { id: 'kimi', state: 'admitted', bin: '/bin/kimi' },
        { id: 'gemini', state: 'admitted' },
        { id: 'grok', state: 'signin' },
      ],
    env: () => ({ HOME: '/h' }),
    home: '/h',
    fetch: 'fetch',
    run: 'run',
    now: () => t.now,
    readers: o.readers ?? ((id: string) => (id === 'gemini' ? null : reader)),
    onChange: (p: any) => changes.push(p),
  });
  return { s, t, readings, contexts, changes };
}
const win = (usedPercent: number, resetsAt: number | null = null, label = '5h') => ({ label, usedPercent, resetsAt });

test('a read gives the reader its context and keeps its windows; only admitted harnesses with a reader are read', async () => {
  const { s, contexts, changes } = service({ readings: [{ state: 'success', windows: [win(40)], plan: 'Pro' }] });
  assert.deepEqual(s.readable(), ['kimi']);
  assert.deepEqual(await s.refresh('kimi', 'now'), {
    windows: [win(40)],
    at: NOW,
    attemptedAt: NOW,
    fetchState: 'success',
    fetchError: null,
    plan: 'Pro',
  });
  assert.deepEqual(contexts[0], { env: { HOME: '/h' }, home: '/h', now: contexts[0].now, fetch: 'fetch', run: 'run', bin: '/bin/kimi' });
  assert.equal(changes.length, 1);
  assert.deepEqual(changes[0].readable, ['kimi']);
  assert.equal(await s.refresh('gemini', 'now'), null);
  assert.equal(await s.refresh('grok', 'now'), null);
  assert.equal(await s.refresh('nope', 'now'), null);
  assert.equal(contexts.length, 1);
});

test('reads follow the shared schedule: a surface opening reads idle figures after 15 min, a turn makes it hot', async () => {
  const ok = { state: 'success', windows: [win(1)] };
  const { s, t, contexts } = service({ readings: [ok, ok, ok, ok] });
  await s.refresh('kimi', 'now');
  t.now += 5 * MIN;
  await s.refresh('kimi', 'surface');
  assert.equal(contexts.length, 1);
  s.used('kimi');
  await s.refresh('kimi', 'surface');
  assert.equal(contexts.length, 2);
  t.now += 16 * MIN;
  await s.refreshAll('surface');
  assert.equal(contexts.length, 3);
});

test('unavailable shows its reason and no windows; a failed read keeps the last good ones with their time, and backs off', async () => {
  const { s, t, contexts } = service({
    readings: [
      { state: 'success', windows: [win(30)], plan: 'P' },
      { state: 'error', reason: 'refused (401)' },
      { state: 'unavailable', reason: 'Not signed in' },
    ],
  });
  await s.refresh('kimi', 'now');
  t.now += MIN;
  assert.deepEqual(await s.refresh('kimi', 'now'), {
    windows: [win(30)],
    at: NOW,
    attemptedAt: NOW + MIN,
    fetchState: 'error',
    fetchError: 'refused (401)',
    plan: 'P',
  });
  // backing off: a read now waits
  await s.refresh('kimi', 'now');
  assert.equal(contexts.length, 2);
  t.now += 3 * MIN;
  assert.deepEqual(await s.refresh('kimi', 'now'), {
    windows: [],
    at: NOW + 4 * MIN,
    attemptedAt: NOW + 4 * MIN,
    fetchState: 'unavailable',
    fetchError: 'Not signed in',
    plan: null,
  });
});

test('a failed first read has no windows, and a reader that throws is a failed read with a fixed reason', async () => {
  const quiet = mock.method(console, 'warn', () => undefined);
  const { s, t } = service({
    readings: [
      { state: 'error', reason: 'x' },
      { throws: new UsageRequestError('The usage request timed out') },
      { throws: new Error('Bearer secret leaked') },
      { throws: 'not an error' },
    ],
  });
  assert.deepEqual((await s.refresh('kimi', 'now'))?.windows, []);
  assert.equal((await s.refresh('kimi', 'now'))?.fetchState, 'error');
  t.now += 3 * MIN;
  assert.equal((await s.refresh('kimi', 'now'))?.fetchError, 'The usage request timed out');
  t.now += 5 * MIN;
  assert.equal((await s.refresh('kimi', 'now'))?.fetchError, 'The usage request failed');
  t.now += 9 * MIN;
  assert.equal((await s.refresh('kimi', 'now'))?.fetchError, 'The usage request failed');
  quiet.mock.restore();
});

test("a quota notice's reset holds the harness until then, across failed reads, until a reading after it; a reset not known, past or too far changes nothing", async () => {
  const { s, t, changes } = service({
    readings: [
      { state: 'unavailable', reason: 'u' },
      { state: 'error', reason: 'e' },
      { state: 'success', windows: [win(10)] },
    ],
  });
  s.limited('kimi', null);
  s.limited('kimi', NOW - 1);
  s.limited('kimi', NOW + 50 * 86_400_000);
  assert.equal(changes.length, 0);
  s.limited('kimi', NOW + 2 * 3_600_000);
  assert.equal(changes.length, 1);
  assert.deepEqual(s.instanceFields('kimi'), { left: 0, limited: true, limitedUntil: NOW + 2 * 3_600_000 });
  // reads that say nothing new keep it
  await s.refresh('kimi', 'now');
  assert.equal(s.entries.get('kimi').limitedUntil, NOW + 2 * 3_600_000);
  t.now += MIN;
  await s.refresh('kimi', 'now');
  assert.equal(s.entries.get('kimi').limitedUntil, NOW + 2 * 3_600_000);
  // a reading after it (credit added, another window) says what is left now
  t.now += 3 * MIN;
  await s.refresh('kimi', 'now');
  assert.equal('limitedUntil' in s.entries.get('kimi'), false);
  assert.deepEqual(s.instanceFields('kimi'), { left: 90, limited: false });
});

test('a reading already under way when a notice came keeps the notice; the next one after it decides', async () => {
  let release: (r: unknown) => void = () => undefined;
  const reads: Promise<unknown>[] = [];
  const reader = {
    read: () => {
      const p = new Promise((r) => {
        release = r;
      });
      reads.push(p);
      return p;
    },
  };
  const { s, t } = service({ readers: () => reader });
  const first = s.refresh('kimi', 'now');
  await new Promise((r) => setImmediate(r));
  t.now += 1000;
  s.limited('kimi', NOW + 3_600_000);
  release({ state: 'success', windows: [win(1)] });
  await first;
  assert.equal(s.entries.get('kimi').limitedUntil, NOW + 3_600_000);
  t.now += MIN;
  const second = s.refresh('kimi', 'now');
  await new Promise((r) => setImmediate(r));
  release({ state: 'success', windows: [win(1)] });
  await second;
  assert.equal('limitedUntil' in s.entries.get('kimi'), false);
  assert.equal(reads.length, 2);
});

test('a notice past its reset says nothing', () => {
  const { s, t } = service();
  s.limited('kimi', NOW + 3_600_000);
  t.now = NOW + 2 * 3_600_000;
  assert.deepEqual(s.instanceFields('kimi'), { left: null, limited: false });
});

test('a full window with no reset counts only from a reading that succeeded, never from one kept across failing reads', async () => {
  const { s, t } = service({
    readings: [
      { state: 'success', windows: [win(100), win(40, (NOW + 3_600_000) / 1000, 'Weekly')] },
      { state: 'error', reason: 'expired' },
    ],
  });
  await s.refresh('kimi', 'now');
  assert.deepEqual(s.instanceFields('kimi'), { left: 0, limited: true });
  t.now += MIN;
  await s.refresh('kimi', 'now');
  // the window with a reset still counts: it ends on its own
  assert.deepEqual(s.instanceFields('kimi'), { left: 60, limited: false });
});

test("a plan only some of the harness's models use is shown, but says nothing of whether the harness is out", async () => {
  const shown = { read: async () => ({ state: 'success', windows: [win(100)] }), drivesLimits: false };
  const { s } = service({ readers: (id: string) => (id === 'kimi' ? shown : null) });
  await s.refresh('kimi', 'now');
  assert.equal(s.payload().usage.kimi.windows.length, 1);
  // every window is told, so no ring calls the harness out for them
  assert.deepEqual(s.payload().partial, ['kimi']);
  assert.deepEqual(s.instanceFields('kimi'), { left: null, limited: false });
  // a quota notice still does
  s.limited('kimi', NOW + 60_000);
  assert.deepEqual(s.instanceFields('kimi'), { left: 0, limited: true, limitedUntil: NOW + 60_000 });
});

test('a harness that is no longer admitted leaves its figures behind, and is read afresh once it is again', async () => {
  const list = [{ id: 'kimi', state: 'admitted' }];
  const ok = { state: 'success', windows: [win(30)] };
  const { s, contexts } = service({ list, readings: [ok, ok, ok] });
  await s.refresh('kimi', 'now');
  s.limited('kimi', NOW + 60_000);
  // being checked again (an update, a Re-check) keeps its figures and its notice's reset
  list[0].state = 'checking';
  assert.deepEqual(Object.keys(s.payload().usage), ['kimi']);
  assert.deepEqual(s.instanceFields('kimi'), { left: 0, limited: true, limitedUntil: NOW + 60_000 });
  list[0].state = 'signin';
  assert.deepEqual(s.payload(), { readable: [], partial: [], usage: {}, local: {} });
  assert.deepEqual(s.instanceFields('kimi'), { left: null, limited: false });
  list[0].state = 'admitted';
  await s.refreshAll('surface');
  assert.equal(contexts.length, 2);
  // a harness that signs out while its read is under way is pruned and refresh returns null
  const inFlight = s.refresh('kimi', 'now');
  list[0].state = 'signin';
  assert.equal(await inFlight, null);
});

test("the identity registry's fields: the tightest window still in its period, and a full one's reset", async () => {
  const sec = (ms: number) => ms / 1000;
  const read = async (windows: any[]) => {
    const { s } = service({ readings: [{ state: 'success', windows }] });
    await s.refresh('kimi', 'now');
    return s;
  };
  assert.deepEqual(service().s.instanceFields('kimi'), { left: null, limited: false });
  assert.deepEqual((await read([win(30), win(80, null, 'Weekly')])).instanceFields('kimi'), { left: 20, limited: false });
  // a window past its reset is not known now
  assert.deepEqual((await read([win(90, sec(NOW - 1000)), win(10)])).instanceFields('kimi'), { left: 90, limited: false });
  assert.deepEqual((await read([win(100, sec(NOW + 3_600_000)), win(100, sec(NOW + 7_200_000), 'Weekly')])).instanceFields('kimi'), {
    left: 0,
    limited: true,
    limitedUntil: NOW + 7_200_000,
  });
  // a full window with no known reset is limited with no time
  assert.deepEqual((await read([win(100), win(100, sec(NOW + 3_600_000))])).instanceFields('kimi'), { left: 0, limited: true });
  const { s } = service({ readings: [{ state: 'unavailable', reason: 'u' }] });
  await s.refresh('kimi', 'now');
  assert.deepEqual(s.instanceFields('kimi'), { left: null, limited: false });
});

test('the background tick reads every readable harness until stopped', async (t) => {
  const timers: any[] = [];
  const cleared: any[] = [];
  const previous = installClock({
    now: () => NOW,
    setInterval: (fn: () => void, ms: number) => {
      const timer = { fn, ms, unref: () => (timer.unrefed = true), unrefed: false };
      timers.push(timer);
      return timer;
    },
    clearInterval: (x: any) => cleared.push(x),
  });
  t.after(() => installClock(previous));
  const { s, contexts } = service({ readings: [{ state: 'success', windows: [] }] });
  s.start();
  s.start();
  assert.equal(timers.length, 2);
  assert.deepEqual(cleared, [timers[0]]);
  assert.equal(timers[1].ms, TICK_MS);
  assert.equal(timers[1].unrefed, true);
  timers[1].fn();
  await new Promise((r) => setImmediate(r));
  assert.equal(contexts.length, 1);
  s.stop();
  s.stop();
  assert.deepEqual(cleared, [timers[0], timers[1]]);
});

test('a read that fails outside the reader is noted, never thrown from the tick', async () => {
  const quiet = mock.method(console, 'warn', () => undefined);
  const { s } = service({ readers: () => ({ read: async () => ({ state: 'success', windows: [] }) }) });
  s.schedule.refresh = () => Promise.reject(new Error('schedule broke'));
  await s.refreshAll('background');
  quiet.mock.restore();
});
