// What the composer's usage ring says beyond its arcs: tooltip rows with the tightest window first, the low window beside the ring, and the hint once a window is out.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { planOutHint, planTipRows, ringAlert } from '../src/components/composer/usageRingText.ts';

const NOW = 1_000_000_000_000;
const w = (label: string, usedPercent: number, resetsAt: number | null = null) => ({ label, usedPercent, resetsAt });
const inHours = (h: number) => NOW / 1000 + h * 3600;

test('tooltip rows lead with the tightest window, keep the rest in order, stop at three, and say a past reset', () => {
  mock.timers.enable({ apis: ['Date'], now: NOW });
  try {
    const rows = planTipRows('claude', [w('5h', 38, inHours(2)), w('Weekly', 20), w('Weekly Opus', 90), w('Weekly Sonnet', 5)]);
    assert.deepEqual(
      rows.map((r) => [r.name, r.used, r.level]),
      [
        ['Weekly · Opus', '90% used', 'warn'],
        ['5-hour limit', '38% used', 'ok'],
        ['Weekly · All models', '20% used', 'ok'],
      ],
    );
    assert.match(rows[1].reset!, /^Resets in 2h 0m · /);
    assert.equal(rows[0].reset, null);
    assert.deepEqual(planTipRows('codex', [w('5h', 100, inHours(-1))]), [
      { name: '5-hour limit', used: '—', level: null, reset: 'Reset since last read' },
    ]);
    assert.deepEqual(planTipRows('codex', []), []);
  } finally {
    mock.timers.reset();
  }
});

test('the ring names a window only once it runs low or out', () => {
  assert.equal(ringAlert(null, null), null);
  assert.equal(ringAlert(w('5h', 40), 40), null);
  assert.equal(ringAlert(w('5h', 40), null), null);
  assert.equal(ringAlert(w('5h', 90), 90), '5h 90% used');
  assert.equal(ringAlert(w('Weekly Opus', 100), 100), 'Wk Opus 100% used');
});

test('a window that is out says to wait for its reset, with the reset when known', () => {
  mock.timers.enable({ apis: ['Date'], now: NOW });
  try {
    assert.equal(planOutHint('codex', [w('5h', 40)]), null);
    assert.equal(planOutHint('codex', [w('5h', 100, inHours(-1))]), null);
    assert.match(planOutHint('codex', [w('5h', 40), w('5h', 100, inHours(1))])!, /^5-hour limit reached · Resets in 1h 0m · /);
    assert.equal(planOutHint('codex', [w('Weekly', 100)]), 'Weekly reached');
    // with two out, the one that lifts last: waiting out the 5h one would still leave the weekly one
    assert.match(planOutHint('codex', [w('5h', 100, inHours(1)), w('Weekly', 100, inHours(72))])!, /^Weekly reached · Resets in 3d 0h · /);
    assert.match(planOutHint('codex', [w('Weekly', 100, inHours(72)), w('5h', 100, inHours(1))])!, /^Weekly reached · /);
    assert.equal(planOutHint('codex', [w('5h', 100, inHours(1)), w('Weekly', 100)]), 'Weekly reached');
  } finally {
    mock.timers.reset();
  }
});
