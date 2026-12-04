// What a basic harness's plan usage says (src/harness/basicUsageView.ts): whether MoPilot reads it, the windows its meters
// draw, its picker figure, and the line under the meters only when they can't say it all; and its account's note.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { basicUsageView } from '../src/harness/basicUsageView.ts';
import { USAGE_STALE_MS } from '../src/harness/usageWindows.ts';

const NOW = Date.now();
const sec = (ms: number) => Math.floor(ms / 1000);
const w = (usedPercent: number, resetsAt: number | null = null, label = '5h') => ({ label, usedPercent, resetsAt });
const entry = (p: Record<string, unknown> = {}) => ({
  windows: [],
  at: NOW,
  attemptedAt: NOW,
  fetchState: 'success',
  fetchError: null,
  plan: null,
  ...p,
});
const view = (u: any, readable = true) => basicUsageView('kimi', { readable: readable ? ['kimi'] : [], usage: u ? { kimi: u } : {} }, NOW);

test('a fresh reading: its tightest window as percent left, and no line under the meters', () => {
  const v = view(entry({ windows: [w(30), w(62, null, 'Weekly')] }));
  assert.deepEqual(v, {
    readable: true,
    windows: [w(30), w(62, null, 'Weekly')],
    partial: false,
    plan: null,
    at: NOW,
    short: '38% left',
    status: null,
    note: null,
  });
});

test('a full window is out until its reset, or just out when the reset is not known; one past its reset is not counted', () => {
  assert.match(
    String(view(entry({ windows: [w(100, sec(NOW + 2 * 3_600_000))] })).short),
    /^Out · resets in 1h 59m|^Out · resets in 2h 0m/,
  );
  assert.equal(view(entry({ windows: [w(100)] })).short, 'Out of usage');
  assert.equal(view(entry({ windows: [w(100, sec(NOW - 60_000))] })).short, null);
});

test("a quota notice's reset says the harness is out until then, over any reading", () => {
  const v = view(entry({ windows: [w(10)], limitedUntil: NOW + 3_600_000 }));
  assert.match(String(v.short), /^Out · resets in (59m|1h 0m)/);
  assert.equal(v.status?.tone, 'warn');
  assert.match(String(v.status?.text), /^Out of usage · resets in/);
  // a notice whose reset passed says nothing
  assert.equal(view(entry({ windows: [w(10)], limitedUntil: NOW - 1 })).short, '90% left');
  // a notice before any read, for a harness MoPilot can't read, still says it
  assert.equal(view({ windows: [], at: 0, attemptedAt: 0, plan: null, limitedUntil: NOW + 60_000 }, false).status?.tone, 'warn');
});

test('the line under the meters: reading, nothing to meter, a failed read with or without old windows, an old reading', () => {
  const empty = { windows: [], partial: false, plan: null, at: null, short: null };
  const reading = { text: 'Reading plan limits…', tone: 'ok' };
  assert.deepEqual(view(undefined), { readable: true, ...empty, status: reading, note: reading });
  // a harness MoPilot reads nothing of is not available, never zero
  assert.deepEqual(view(undefined, false), { readable: false, ...empty, status: null, note: { text: 'Usage not available', tone: 'ok' } });
  // an entry with a reading still renders its windows even if the harness is no longer in readable
  assert.equal(view(entry({ windows: [w(20)] }), false).status, null);
  assert.deepEqual(view(entry({ fetchState: 'unavailable', fetchError: 'No OpenCode Go plan on this account', windows: [w(5)] })), {
    readable: true,
    ...empty,
    status: { text: 'No OpenCode Go plan on this account', tone: 'ok' },
    note: { text: 'Usage not available · No OpenCode Go plan on this account', tone: 'ok' },
  });
  assert.equal(view(entry({ fetchState: 'unavailable', fetchError: null })).status?.text, 'No plan limits to show');
  const failed = view(entry({ fetchState: 'error', fetchError: 'refused (401)', windows: [w(20)], at: NOW - 3 * 3_600_000 - 5 * 60_000 }));
  assert.equal(failed.short, '80% left');
  assert.deepEqual(failed.status, { text: "Couldn't refresh (refused (401)) · as of 3h 5m ago", tone: 'warn' });
  assert.equal(
    view(entry({ fetchState: 'error', fetchError: null, windows: [w(1)], at: NOW - 2 * 86_400_000 })).status?.text,
    "Couldn't refresh (the request failed) · as of 2d 0h ago",
  );
  assert.deepEqual(view(entry({ fetchState: 'error', fetchError: 'offline' })).status, { text: 'offline', tone: 'warn' });
  assert.deepEqual(view(entry({ fetchState: 'error', fetchError: '' })).status, { text: "Couldn't read its plan limits", tone: 'warn' });
  assert.deepEqual(view(entry({ windows: [w(1)], at: NOW - USAGE_STALE_MS - 10 * 60_000 })).status?.tone, 'warn');
  assert.match(
    String(view(entry({ windows: [w(1)], at: NOW - USAGE_STALE_MS - 60_000 })).status?.text),
    /^As of \d+m ago$|^As of \d+h \d+m ago$/,
  );
  // a reading in the future (a clock moved back) is not old
  assert.equal(view(entry({ windows: [w(1)], at: NOW + 60_000 })).status, null);
});

test('a quota notice on a harness with nothing to meter is not also called not available', () => {
  const v = view(entry({ fetchState: 'unavailable', fetchError: 'No OpenCode Go plan to meter', limitedUntil: NOW + 3_600_000 }));
  assert.match(v.note!.text, /^Out of usage · resets in/);
});

test('a plan only some models use says so, and carries its name and when it was read', () => {
  const v = basicUsageView(
    'antigravity',
    {
      readable: ['antigravity'],
      partial: ['antigravity'],
      usage: { antigravity: entry({ windows: [w(100)], plan: 'Pro', at: NOW }) as any },
    },
    NOW,
  );
  assert.deepEqual([v.partial, v.plan, v.at], [true, 'Pro', NOW]);
  // a successful reading with no time known says none
  assert.equal(view(entry({ windows: [w(1)], at: 0 })).at, null);
  // a read that succeeded with nothing to draw is not available
  assert.deepEqual(view(entry()).note, { text: 'Usage not available', tone: 'ok' });
});
