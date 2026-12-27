// The usage history in main: readings taken where main already receives them (Claude Code's /usage answers, Codex's rate limits), kept in one file beside account-meta.json, read back after a restart, gone only when the login is removed. Data is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { UsageHistory, usageHistoryFor } = require('../electron/identity/usageHistory.cjs');
const { createUsageSchedule } = require('../electron/harness/claude/usageSchedule.cjs');
const { UsageRefresh } = require('../electron/identity/contract/usageRefresh.cjs');
const { seriesKey, moveAccount, HISTORY_EVERY_MS } = require('../shared/usageHistory.mjs');

const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), 'usage-history-'));
const NOW = 1_800_000_000_000;
const five = (usedPercent: number, extra: object = {}) => ({ label: '5h', usedPercent, resetsAt: NOW / 1000 + 3600, ...extra });

test('a reading is kept at most every 30 minutes, written, and read back after a restart', () => {
  const file = path.join(folder(), 'usage-history.json');
  let now = NOW;
  const h = new UsageHistory({ file, now: () => now });
  h.record('claude', 'b', [five(10)], NOW - 3000);
  h.record('claude', 'b', [five(11)], NOW - 2000);
  assert.deepEqual(h.list()[seriesKey('claude', 'b', '5h')], [[NOW - 3000, 10]]);
  now = NOW + HISTORY_EVERY_MS;
  h.record('claude', 'b', [five(20)], NOW - 3000 + HISTORY_EVERY_MS);
  const again = new UsageHistory({ file, now: () => now });
  assert.equal(again.list()[seriesKey('claude', 'b', '5h')].length, 2);
});

test('a login that is not listed yet loses nothing: only a removal deletes readings', () => {
  const h = new UsageHistory({ file: path.join(folder(), 'h.json'), now: () => NOW });
  h.record('claude', 'b', [five(10)], NOW - 1000);
  h.record('codex', 'a', [five(12)], NOW - 1000);
  // the CLI's own login read first, before the added ones are listed
  h.record('claude', 'default', [five(5)], NOW - 500);
  assert.equal(Object.keys(h.list()).length, 3);
  h.forget('claude', 'b');
  assert.deepEqual(Object.keys(h.list()).sort(), [seriesKey('claude', 'default', '5h'), seriesKey('codex', 'a', '5h')].sort());
  // a login with nothing kept is nothing to forget, and nothing is told
  const told: unknown[] = [];
  h.onChange = (x: unknown) => told.push(x);
  h.forget('claude', 'b');
  assert.deepEqual(told, []);
});

test('Codex windows are named by their length, and a key, or figures that say nothing, add nothing', () => {
  const h = new UsageHistory({ file: path.join(folder(), 'h.json'), now: () => NOW });
  const told: unknown[] = [];
  h.onChange = (x: unknown) => told.push(x);
  h.recordCodex('a', {
    at: NOW - 100,
    primary: { usedPercent: 30, windowDurationMins: 300, resetsAt: NOW / 1000 + 100 },
    secondary: { usedPercent: 10, windowDurationMins: 10080, resetsAt: NOW / 1000 + 100_000 },
  });
  assert.deepEqual(Object.keys(h.list()).sort(), [seriesKey('codex', 'a', '5h'), seriesKey('codex', 'a', 'Weekly')].sort());
  assert.equal(told.length, 1);
  h.recordCodex('b', null);
  h.recordCodex('b', { at: NOW, primary: { usedPercent: Number.NaN } });
  h.recordCodex('b', { primary: { usedPercent: 3 } });
  // the same reading again changes nothing
  h.recordCodex('a', { at: NOW - 100, primary: { usedPercent: 31, windowDurationMins: 300, resetsAt: NOW / 1000 + 100 } });
  assert.equal(told.length, 1);
  assert.equal(Object.keys(h.list()).length, 2);
});

test('a file that cannot be read starts empty, and one that cannot be written is recorded and held for this run', () => {
  const dir = folder();
  const bad = path.join(dir, 'bad.json');
  fs.writeFileSync(bad, '{nope');
  assert.deepEqual(new UsageHistory({ file: bad }).list(), {});
  fs.writeFileSync(path.join(dir, 'other.json'), JSON.stringify({ version: 7, history: { x: [[1, 1]] } }));
  assert.deepEqual(new UsageHistory({ file: path.join(dir, 'other.json') }).list(), {});
  const failing = new UsageHistory({
    file: path.join(dir, 'f.json'),
    now: () => NOW,
    io: {
      ...fs,
      writeFileSync: () => {
        throw new Error('disk full');
      },
    } as never,
  });
  failing.record('claude', 'b', [five(10)], NOW - 10);
  assert.equal(Object.keys(failing.list()).length, 1);
});

test('one history serves a data folder', () => {
  const dir = folder();
  assert.equal(usageHistoryFor(dir), usageHistoryFor(dir));
  assert.notEqual(usageHistoryFor(dir), usageHistoryFor(folder()));
});

function schedule(o: { account?: string | null; fail?: boolean } = {}) {
  const who = { account: o.account === undefined ? null : o.account };
  const readings: unknown[][] = [];
  const clock = { t: NOW };
  const s = createUsageSchedule({
    read: async () => (o.fail ? Promise.reject(new Error('no')) : 'Current session: 8% used · resets 5pm (UTC)'),
    measuredAt: () => clock.t,
    configIdOf: (a: string | undefined) => a ?? 'cur',
    active: () => 'cur',
    policy: new UsageRefresh({ now: () => clock.t }),
    now: () => clock.t,
    accountOf: () => who.account,
    onReading: (...r: unknown[]) => readings.push(r),
  });
  return { s, readings, clock, who };
}

test('a /usage read of a login hands its windows to the history, with when they were measured', async () => {
  const { s, readings } = schedule();
  await s.usage('bin', 'a', 'now');
  assert.equal(readings.length, 1);
  const [login, windows, at] = readings[0] as [string, { label: string; usedPercent: number }[], number];
  assert.deepEqual([login, windows.map((w) => [w.label, w.usedPercent]), at], ['a', [['5h', 8]], NOW]);
});

test('what a turn reported is handed over beside it, and a failed read hands over nothing', async () => {
  const { s, readings } = schedule();
  s.heard('a', { rateLimitType: 'five_hour', utilization: 0.5, resetsAt: NOW / 1000 + 600 });
  await s.usage('bin', 'a', 'now');
  assert.equal(readings.length, 2);
  const failed = schedule({ fail: true });
  await failed.s.usage('bin', 'a', 'now');
  assert.equal(failed.readings.length, 0);
});

test('figures of another server account than the login is now are not kept for it', async () => {
  const same = schedule({ account: null });
  await same.s.usage('bin', 'a', 'now');
  assert.equal(same.readings.length, 1);
  // read while the login was one server account, answered after it became another: not that login's reading
  const other = schedule({ account: 'server-1' });
  await other.s.usage('bin', 'a', 'now');
  assert.equal(other.readings.length, 1);
  other.who.account = 'server-2';
  await other.s.usage('bin', 'a', 'background');
  assert.equal(other.readings.length, 1);
});

test('an answer with no window in it keeps nothing', async () => {
  const empty = createUsageSchedule({
    read: async () => 'nothing to see here',
    measuredAt: () => NOW,
    configIdOf: (a: string | undefined) => a ?? 'cur',
    active: () => 'cur',
    policy: new UsageRefresh({ now: () => NOW }),
    now: () => NOW,
    onReading: () => assert.fail('no reading to keep'),
  });
  assert.equal((await empty.usage('bin', 'a', 'now')).state, 'success');
});

test('what main keeps is told to every window, for the notes and for the history', async () => {
  const { register } = require('../electron/app/ipc/accountMeta.cjs');
  const dir = folder();
  const handlers = new Map<string, (...a: any[]) => any>();
  const told: unknown[][] = [];
  register(
    { handle: (name: string, fn: (...a: any[]) => any) => handlers.set(name, fn) },
    { app: { getPath: () => dir }, broadcastAll: (...a: unknown[]) => told.push(a) },
  );
  usageHistoryFor(dir).record('claude', 'b', [five(10)], NOW - 100);
  assert.deepEqual(told.at(-1), ['usageHistory:changed', usageHistoryFor(dir).list()]);
  assert.deepEqual(await handlers.get('usageHistory:list')!(), usageHistoryFor(dir).list());
});

test('a history that cannot take a reading never fails the read', async () => {
  const s = createUsageSchedule({
    read: async () => 'Current session: 8% used · resets 5pm (UTC)',
    measuredAt: () => NOW,
    configIdOf: (a: string | undefined) => a ?? 'cur',
    active: () => 'cur',
    policy: new UsageRefresh({ now: () => NOW }),
    now: () => NOW,
    onReading: () => {
      throw new Error('full');
    },
  });
  assert.equal((await s.usage('bin', 'a', 'now')).state, 'success');
});

test('readings given to another record of an account merge with its own, in time order', () => {
  const at = (n: number) => [NOW - n, 10] as [number, number];
  const history = { [seriesKey('claude', 'old', '5h')]: [at(3000), at(1000)], [seriesKey('claude', 'new', '5h')]: [at(2000)] };
  assert.deepEqual(moveAccount(history, 'claude', 'old', 'new'), { [seriesKey('claude', 'new', '5h')]: [at(3000), at(2000), at(1000)] });
  assert.equal(moveAccount(history, 'codex', 'old', 'new'), history);
});
