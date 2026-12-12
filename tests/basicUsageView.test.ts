// What a basic harness's plan usage says (src/harness/basicUsageView.ts): whether MoPilot reads it, the windows its meters
// draw, its picker figure, and the line under the meters only when they can't say it all; and its account's note.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { basicUsageView } from '../src/harness/basicUsageView.ts';
import { resetDate, USAGE_STALE_MS } from '../src/harness/usageWindows.ts';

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

test('a fresh reading: its tightest window as percent left with window name, and no line under the meters', () => {
  const v = view(entry({ windows: [w(30), w(62, null, 'Weekly')] }));
  assert.deepEqual(v, {
    readable: true,
    windows: [w(30), w(62, null, 'Weekly')],
    partial: false,
    plan: null,
    local: null,
    at: NOW,
    short: '38% left (weekly)',
    shortcut: '38% left (weekly)',
    meter: { left: 38, reset: null },
    status: null,
    note: null,
  });
  assert.equal(view(entry({ windows: [w(40, null, 'Monthly')] })).short, '60% left (monthly)');
  assert.equal(view(entry({ windows: [w(40, null, 'Limit')] })).short, '60% left');
  // grouped windows (Antigravity): picker row keeps the group and window, narrow menu shortcut keeps the window
  const grouped = view(entry({ windows: [w(62, null, 'Gemini models · Weekly'), w(20, null, 'Claude and GPT models · 5h')] }));
  assert.equal(grouped.short, '38% left (Gemini models · weekly)');
  assert.equal(grouped.shortcut, '38% left (weekly)');
});

test('a full window is out until its reset, or just out when the reset is not known; one past its reset is not counted', () => {
  assert.match(
    String(view(entry({ windows: [w(100, sec(NOW + 2 * 3_600_000))] })).short),
    /^Out \(5h\) · resets in 1h 59m|^Out \(5h\) · resets in 2h 0m/,
  );
  // when multiple windows are full, the one whose reset lifts last is named
  assert.match(
    String(view(entry({ windows: [w(100, sec(NOW + 2 * 3_600_000), '5h'), w(100, sec(NOW + 48 * 3_600_000), 'Weekly')] })).short),
    /^Out \(weekly\) · resets in /,
  );
  assert.equal(view(entry({ windows: [w(100)] })).short, 'Out of usage (5h)');
  assert.equal(view(entry({ windows: [w(100, null, 'Limit')] })).short, 'Out of usage');
  const groupedOut = view(entry({ windows: [w(100, sec(NOW + 2 * 3_600_000), 'Gemini models · 5h')] }));
  assert.match(String(groupedOut.short), /^Out \(Gemini models · 5h\) · resets in /);
  // the menu row's compact figure leaves the reset to its meter
  assert.equal(groupedOut.shortcut, 'Out of usage (5h)');
  assert.equal(view(entry({ windows: [w(100, sec(NOW - 60_000))] })).short, null);
});

test("a quota notice's reset says the harness is out until then, over any reading", () => {
  const v = view(entry({ windows: [w(10)], limitedUntil: NOW + 3_600_000 }));
  assert.match(String(v.short), /^Out · resets in (59m|1h 0m)/);
  assert.equal(v.status?.tone, 'warn');
  assert.match(String(v.status?.text), /^Out of usage · resets in/);
  // with an exhausted window known, the notice's figure still says which window is out
  const known = view(entry({ windows: [w(100, sec(NOW + 3_600_000), '5h')], limitedUntil: NOW + 3_600_000 }));
  assert.match(String(known.short), /^Out \(5h\) · resets in /);
  assert.equal(known.shortcut, 'Out of usage (5h)');
  // a notice whose reset is another window's names none, rather than pairing the wrong window with its reset
  const other = view(entry({ windows: [w(100, sec(NOW + 72 * 3_600_000), 'Weekly')], limitedUntil: NOW + 3_600_000 }));
  assert.match(String(other.short), /^Out · resets in /);
  assert.doesNotMatch(String(other.short), /weekly/);
  // a limited window with no reset, or one that is not exhausted, cannot be matched to the notice either
  const unnamed = view(
    entry({
      windows: [w(10, sec(NOW + 3_600_000), '5h'), w(100, null, 'Weekly')],
      limitedUntil: NOW + 3_600_000,
    }),
  );
  assert.match(String(unnamed.short), /^Out · resets in /);
  assert.doesNotMatch(String(unnamed.short), /weekly/);
  // a notice whose reset passed says nothing
  assert.equal(view(entry({ windows: [w(10)], limitedUntil: NOW - 1 })).short, '90% left (5h)');
  // a notice before any read, for a harness MoPilot can't read, still says it
  assert.equal(view({ windows: [], at: 0, attemptedAt: 0, plan: null, limitedUntil: NOW + 60_000 }, false).status?.tone, 'warn');
});

test('the line under the meters: reading, nothing to meter, a failed read with or without old windows, an old reading', () => {
  const empty = { windows: [], partial: false, plan: null, local: null, at: null, short: null, shortcut: null, meter: null };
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
  assert.equal(failed.short, '80% left (5h)');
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

test("the menu row's meter: the figure's window and its reset date, an exhausted window's, a quota notice's", () => {
  const reset = sec(NOW + 3 * 86_400_000);
  // the tightest window, with the date it resets
  assert.deepEqual(view(entry({ windows: [w(30, sec(NOW + 3_600_000)), w(62, reset, 'Weekly')] })).meter, {
    left: 38,
    reset: resetDate({ resetsAt: reset }, NOW),
  });
  // a window that ran out: empty, with its reset
  assert.deepEqual(view(entry({ windows: [w(100, reset)] })).meter, { left: 0, reset: resetDate({ resetsAt: reset }, NOW) });
  // a quota notice, matched to a window or not: empty until the notice's reset
  const notice = NOW + 2 * 3_600_000;
  assert.deepEqual(view(entry({ windows: [w(20)], limitedUntil: notice })).meter, {
    left: 0,
    reset: resetDate({ resetsAt: sec(notice) }, NOW),
  });
  // no figure, no meter
  assert.equal(view(entry({ windows: [] })).meter, null);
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

test('what it counted here is its own line: tokens, the cost it reports, and how old an old count is', () => {
  const line = (l?: Record<string, unknown>) =>
    basicUsageView('opencode', { readable: ['opencode'], usage: {}, ...(l ? { local: { opencode: l as any } } : {}) }, NOW).local;
  assert.equal(line({ days: 30, tokens: 1_200_000, costUsd: 3.1, at: NOW }), 'Last 30 days · 1.2M tokens · $3.10 reported');
  assert.equal(line({ days: 30, tokens: 500, costUsd: null, at: NOW - 3 * 3_600_000 }), 'Last 30 days · 500 tokens · as of 3h 0m ago');
  // nothing counted, or no count at all: no line, never a zero
  assert.equal(line({ days: 30, tokens: 0, costUsd: null, at: NOW }), null);
  assert.equal(line(), null);
});
