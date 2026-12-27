// Pace of a plan window: the length from its name, the share of time passed and when use is clearly ahead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { windowMinutes, elapsedShare, paceOf, AHEAD_BY, AHEAD_OF_PACE } from '../shared/usagePace.mjs';

const NOW = 1_000_000_000_000;
const inSec = (mins: number) => (NOW + mins * 60_000) / 1000;

test('a window name gives its length, an unknown name none', () => {
  assert.equal(windowMinutes('45m'), 45);
  assert.equal(windowMinutes(null), null);
  assert.equal(windowMinutes(undefined), null);
  assert.equal(windowMinutes('5h'), 300);
  assert.equal(windowMinutes('2d'), 2880);
  assert.equal(windowMinutes('Weekly'), 10080);
  assert.equal(windowMinutes('Weekly Sonnet'), 10080);
  assert.equal(windowMinutes('Limit'), null);
  assert.equal(windowMinutes('Usage'), null);
  assert.equal(windowMinutes(null), null);
  assert.equal(windowMinutes(undefined), null);
});

test('the share of time passed comes from the reset time and the length', () => {
  assert.equal(elapsedShare({ label: '5h', resetsAt: inSec(150) }, NOW), 50);
  assert.equal(elapsedShare({ label: 'Limit', resetsAt: inSec(150) }, NOW), null);
  assert.equal(elapsedShare({ label: '5h', resetsAt: null }, NOW), null);
  assert.equal(elapsedShare({ label: '5h', resetsAt: inSec(-5) }, NOW), null);
  assert.equal(elapsedShare({ label: '5h', resetsAt: inSec(400) }, NOW), null);
});

test('use is clearly ahead only by the margin, and never once the window is full', () => {
  const at = (used: number) => paceOf({ label: '5h', usedPercent: used, resetsAt: inSec(150) }, NOW);
  assert.deepEqual(at(60), { elapsed: 50, ahead: true });
  assert.equal(at(50 + AHEAD_BY)?.ahead, true);
  assert.equal(at(50 + AHEAD_BY - 1)?.ahead, false);
  assert.equal(at(20)?.ahead, false);
  assert.equal(at(100)?.ahead, false);
});

test('nothing is said when the length, the reset or the use is not known', () => {
  assert.equal(paceOf({ label: 'Limit', usedPercent: 90, resetsAt: inSec(60) }, NOW), null);
  assert.equal(paceOf({ label: '5h', usedPercent: 90, resetsAt: null }, NOW), null);
  assert.equal(paceOf({ label: '5h', usedPercent: null, resetsAt: inSec(60) }, NOW), null);
  assert.equal(paceOf({ label: '5h', usedPercent: Number.NaN, resetsAt: inSec(60) }, NOW), null);
  assert.equal(AHEAD_OF_PACE, 'Ahead of pace');
});

test('the default clock is the current time', () => {
  const soon = (Date.now() + 150 * 60_000) / 1000;
  assert.equal(paceOf({ label: '5h', usedPercent: 90, resetsAt: soon })?.ahead, true);
});
