// The snooze rules every reader shares (shared/snooze.mjs): the times the menu offers, what a stored snooze or limit means, and the time left.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SNOOZE_MS,
  isBack,
  isSnoozed,
  limitOf,
  limitedWords,
  snoozeChoices,
  snoozeOf,
  timeLeft,
  validUntil,
} from '../shared/snooze.mjs';

const at = (h: number, m = 0, day = 23) => new Date(2026, 11, day, h, m).getTime();

test('the menu offers an hour, this evening, tomorrow morning and, while limited, until usage resets', () => {
  const now = at(10);
  const ids = (reset: number | null = null) => snoozeChoices(now, reset).map((c) => c.id);
  assert.deepEqual(ids(), ['hour', 'evening', 'tomorrow']);
  assert.equal(snoozeChoices(now)[0].until, now + 3_600_000);
  assert.equal(snoozeChoices(now)[1].until, at(18));
  assert.equal(snoozeChoices(now)[2].until, at(9, 0, 24));
  // the reset joins in time order; a reset that is past, absent or over a year away is not offered
  assert.deepEqual(ids(at(12)), ['hour', 'reset', 'evening', 'tomorrow']);
  assert.deepEqual(ids(now - 1), ['hour', 'evening', 'tomorrow']);
  assert.deepEqual(ids(now + MAX_SNOOZE_MS + 1), ['hour', 'evening', 'tomorrow']);
  assert.deepEqual(ids(Number.NaN), ['hour', 'evening', 'tomorrow']);
  assert.equal(snoozeChoices(now, at(12)).find((c) => c.id === 'reset')?.until, at(12));
});

test('this evening is left out once it is less than half an hour away', () => {
  assert.deepEqual(
    snoozeChoices(at(17, 29)).map((c) => c.id),
    // 18:00 is sooner than an hour from now
    ['evening', 'hour', 'tomorrow'],
  );
  assert.deepEqual(
    snoozeChoices(at(17, 31)).map((c) => c.id),
    ['hour', 'tomorrow'],
  );
  assert.deepEqual(
    snoozeChoices(at(21)).map((c) => c.id),
    ['hour', 'tomorrow'],
  );
});

test('only a time ahead and within a year is a time to snooze until', () => {
  const now = 1_000_000;
  assert.equal(validUntil(now + 1, now), true);
  assert.equal(validUntil(now + MAX_SNOOZE_MS, now), true);
  for (const bad of [now, now - 1, now + MAX_SNOOZE_MS + 1, Number.NaN, Infinity, '5', null, undefined])
    assert.equal(validUntil(bad, now), false);
});

test('a stored snooze is snoozed, back, or nothing', () => {
  assert.deepEqual(snoozeOf({ until: 5, at: 1 }), { until: 5, at: 1, back: null });
  assert.deepEqual(snoozeOf({ until: null, at: 2, back: 'failed' }), { until: null, at: 2, back: 'failed' });
  // a time wins over a back mark; an unknown reason, a bad time or a stranger is nothing
  assert.deepEqual(snoozeOf({ until: 5, back: 'time' }), { until: 5, at: 0, back: null });
  for (const bad of [null, undefined, 'x', 3, {}, { until: 0 }, { until: Number.NaN }, { back: 'sleepy' }, { back: 7 }])
    assert.equal(snoozeOf(bad), null);
  assert.equal(isSnoozed({ until: 5, at: 1 }), true);
  assert.equal(isSnoozed({ back: 'time', at: 1 }), false);
  assert.equal(isSnoozed(null), false);
  assert.equal(isBack({ back: 'question', at: 1 }), true);
  assert.equal(isBack({ until: 5, at: 1 }), false);
});

test('a stored limit keeps when it was hit and, when known, when it lifts', () => {
  assert.deepEqual(limitOf({ at: 3, resetsAt: 9 }), { at: 3, resetsAt: 9 });
  assert.deepEqual(limitOf({ resetsAt: null }), { at: 0, resetsAt: null });
  assert.deepEqual(limitOf({ at: Number.NaN, resetsAt: -1 }), { at: 0, resetsAt: null });
  for (const bad of [null, undefined, 4, 'x']) assert.equal(limitOf(bad), null);
});

test('the time left reads in minutes, hours and days, and is empty once it has passed', () => {
  const now = 1_000_000;
  assert.equal(timeLeft(now + 30_000, now), '1 min');
  assert.equal(timeLeft(now + 45 * 60_000, now), '45 min');
  assert.equal(timeLeft(now + 3 * 3_600_000, now), '3 h');
  assert.equal(timeLeft(now + 50 * 3_600_000, now), '2 d');
  assert.equal(timeLeft(now, now), '');
  assert.equal(timeLeft(now - 5, now), '');
});

test('Limited says how long is left while the reset is ahead, and nothing once it has lifted', () => {
  const now = 10_000_000;
  assert.deepEqual(limitedWords({ at: now, resetsAt: now + 2 * 3_600_000 }, now), { label: 'Limited', left: '2 h' });
  assert.equal(limitedWords({ at: now - 1000, resetsAt: now - 1 }, now), null);
  assert.equal(limitedWords(null, now), null);
  // a limit with no known reset says Limited alone, for a day
  assert.deepEqual(limitedWords({ at: now - 3_600_000, resetsAt: null }, now), { label: 'Limited', left: '' });
  assert.equal(limitedWords({ at: now - 25 * 3_600_000, resetsAt: null }, now), null);
});

// the typings of window.native.snooze are a module of types only; loading it must stay harmless
test('the native snooze typings load as an empty module', async () => {
  await import('../src/lib/native/snooze.ts');
});
