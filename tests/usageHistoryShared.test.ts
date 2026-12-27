// The usage history kept for a chart: one reading per window every 30 minutes, 60 days, gone with its login, and when it is enough to draw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HISTORY_EVERY_MS,
  HISTORY_KEEP_MS,
  HISTORY_MIN_READINGS,
  HISTORY_MIN_SPAN_MS,
  dailyPeaks,
  hasEnough,
  keepAccounts,
  readHistory,
  recordReading,
  recordWindows,
  seriesKey,
} from '../shared/usageHistory.mjs';

const NOW = new Date(2026, 11, 23, 12, 0, 0).getTime();
const r = (over: Partial<Parameters<typeof recordReading>[1]> = {}) => ({
  harness: 'claude',
  account: 'a',
  window: '5h',
  used: 40,
  at: NOW,
  ...over,
});
const key = seriesKey('claude', 'a', '5h');

test('a first reading is kept, one within 30 minutes of it is not, a later one is', () => {
  const one = recordReading({}, r(), NOW);
  assert.deepEqual(one[key], [[NOW, 40]]);
  assert.equal(recordReading(one, r({ at: NOW + HISTORY_EVERY_MS - 1, used: 50 }), NOW + HISTORY_EVERY_MS), one);
  const two = recordReading(one, r({ at: NOW + HISTORY_EVERY_MS, used: 50.4 }), NOW + HISTORY_EVERY_MS);
  assert.deepEqual(two[key], [
    [NOW, 40],
    [NOW + HISTORY_EVERY_MS, 50],
  ]);
});

test('each login and window has its own series', () => {
  const h = recordReading(recordReading({}, r(), NOW), r({ window: 'Weekly' }), NOW);
  assert.equal(Object.keys(h).length, 2);
  assert.equal(Object.keys(recordReading(h, r({ account: 'b' }), NOW)).length, 3);
});

test('a reading that is not a percent or comes from the future is refused', () => {
  const none = {};
  assert.equal(recordReading(none, r({ used: -1 }), NOW), none);
  assert.equal(recordReading(none, r({ used: 101 }), NOW), none);
  assert.equal(recordReading(none, r({ used: Number.NaN }), NOW), none);
  assert.equal(recordReading(none, r({ at: Number.NaN }), NOW), none);
  assert.equal(recordReading(none, r({ at: NOW + 3_600_000 }), NOW), none);
});

test('readings older than 60 days go when a new one is kept', () => {
  const old = NOW - HISTORY_KEEP_MS - 1;
  const h = { [key]: [[old, 10] as [number, number], [NOW - HISTORY_EVERY_MS * 2, 20] as [number, number]] };
  assert.deepEqual(recordReading(h, r(), NOW)[key], [
    [NOW - HISTORY_EVERY_MS * 2, 20],
    [NOW, 40],
  ]);
});

test('a stored value is read back keeping only well-formed readings in time order', () => {
  assert.deepEqual(readHistory(null), {});
  assert.deepEqual(readHistory([1]), {});
  assert.deepEqual(readHistory('x'), {});
  assert.deepEqual(readHistory({ a: [[2, 5], 'bad', [1, 4], [1], [Number.NaN, 1]], b: 'no', c: [] }), {
    a: [
      [1, 4],
      [2, 5],
    ],
  });
});

test('a removed login keeps no readings, and the others keep theirs', () => {
  const h = recordReading(recordReading(recordReading({}, r(), NOW), r({ account: 'b' }), NOW), r({ harness: 'codex' }), NOW);
  const without = keepAccounts(h, 'claude', (a) => a !== 'a');
  assert.deepEqual(Object.keys(without).sort(), [seriesKey('claude', 'b', '5h'), seriesKey('codex', 'a', '5h')].sort());
  assert.equal(
    keepAccounts(h, 'claude', () => true),
    h,
  );
});

test('a window shows its peak per day over the range, oldest first, empty days null', () => {
  const day = (back: number, hour: number) => new Date(2026, 11, 23 - back, hour).getTime();
  const peaks = dailyPeaks(
    [
      [day(2, 9), 30],
      [day(2, 15), 70],
      [day(0, 8), 10],
    ],
    3,
    NOW,
  );
  assert.deepEqual(peaks, [
    { day: '2026-12-21', peak: 70 },
    { day: '2026-12-22', peak: null },
    { day: '2026-12-23', peak: 10 },
  ]);
  assert.equal(dailyPeaks([], 30, NOW).length, 30);
});

test('a chart needs enough readings over enough time', () => {
  const spread = Array.from({ length: HISTORY_MIN_READINGS }, (_, i) => [NOW + (i * HISTORY_MIN_SPAN_MS) / 2, 10] as [number, number]);
  assert.equal(hasEnough([spread]), true);
  assert.equal(hasEnough([spread.slice(1)]), false);
  assert.equal(hasEnough([spread.map(([at, u]) => [NOW + (at - NOW) / 100, u] as [number, number])]), false);
  assert.equal(hasEnough([[], spread]), true);
  assert.equal(hasEnough([]), false);
});

test('every window of a reading is kept, one whose reset had passed when it was measured is not, and one that cannot say when it resets is', () => {
  const at = 2_000_000_000_000;
  const windows = [
    { label: '5h', usedPercent: 10, resetsAt: at / 1000 + 60 },
    { label: 'Weekly', usedPercent: 20, resetsAt: at / 1000 - 60 },
    { label: 'Opus', usedPercent: 30, resetsAt: null },
    { label: 'Sonnet', usedPercent: 40 },
  ];
  const kept = recordWindows({}, 'claude', 'a', windows, at);
  assert.deepEqual(Object.keys(kept), [
    seriesKey('claude', 'a', '5h'),
    seriesKey('claude', 'a', 'Opus'),
    seriesKey('claude', 'a', 'Sonnet'),
  ]);
  assert.deepEqual(kept[seriesKey('claude', 'a', '5h')], [[at, 10]]);
  // a reading measured before it is kept is kept at the time it was measured
  assert.deepEqual(recordWindows({}, 'codex', 'b', [windows[0]], at - 5000, at)[seriesKey('codex', 'b', '5h')], [[at - 5000, 10]]);
});
