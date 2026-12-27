// What a login's usage history and today's spend show: the readings main keeps, read over the bridge and followed as main tells; a
// disclosure per login, closed, with nothing at all until there are enough readings; the days in words; and the spend of a harness
// that pays per use (an API key, an agent with no plan), counted only from requests it paid for itself.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h, act } from 'react';
import { createRoot } from 'react-dom/client';
import './support/dom.ts';
import { fakeNative, installNativeStub } from './support/ports/native.ts';
import { HISTORY_EVERY_MS, seriesKey } from '../shared/usageHistory.mjs';

let history: () => Promise<any> = async () => ({});
const told: ((h: any) => void)[] = [];
let summary: () => Promise<any> = async () => ({ rows: [], rollup: 'ok' });
installNativeStub(
  fakeNative({
    accountMeta: {
      history: () => history(),
      onHistoryChanged: (cb: (h: any) => void) => {
        told.push(cb);
        return () => void told.splice(told.indexOf(cb), 1);
      },
    },
    ledger: { summary: () => summary() },
  }),
);
const store = await import('../src/session/harness/usageHistoryStore.ts');
const { UsageHistory, historyWindows } = await import('../src/components/accounts/UsageHistory.tsx');
const spendKit = await import('../src/components/composer/SpendToday.tsx');
const { spendToday, dayStem, dayWords } = await import('../src/lib/costView.ts');

const NOW = new Date(2026, 11, 23, 15, 0, 0).getTime();
const roots: any[] = [];
async function render(node: any) {
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  roots.push(root);
  await act(async () => root.render(node));
  return el;
}
afterEach(async () => {
  await act(async () => {
    for (const root of roots.splice(0)) root.unmount();
  });
  document.body.innerHTML = '';
  store.resetUsageHistory();
  spendKit.forgetSpend();
  history = async () => ({});
  summary = async () => ({ rows: [], rollup: 'ok' });
});

const spread = (n: number, used = 40) =>
  Array.from({ length: n }, (_, i) => [NOW - (n - i) * HISTORY_EVERY_MS, used + i] as [number, number]);

test('windows get a strip each, the shortest first, at most three', () => {
  assert.deepEqual(historyWindows([{ label: 'Weekly' }, { label: '5h' }, { label: 'Weekly' }]), ['5h', 'Weekly']);
  assert.deepEqual(historyWindows([{ label: 'Limit' }, { label: '5h' }, { label: '2d' }, { label: 'Weekly' }]), ['5h', '2d', 'Weekly']);
  assert.deepEqual(historyWindows([]), []);
  // windows of no known length keep the order they came in
  assert.deepEqual(historyWindows([{ label: 'Pro' }, { label: 'Plus' }]), ['Pro', 'Plus']);
});

test('the history is read from main once, followed as main tells, and read again after a failed read', async () => {
  let reads = 0;
  history = async () => {
    reads++;
    if (reads === 1) throw new Error('not yet');
    return { a: [[1, 2]] };
  };
  await store.loadUsageHistory();
  assert.deepEqual(store.getUsageHistory(), {});
  await store.loadUsageHistory();
  await store.loadUsageHistory();
  assert.equal(reads, 2);
  assert.deepEqual(store.getUsageHistory(), { a: [[1, 2]] });
  // a removal or a new reading in another window
  told[0]({ b: [[3, 4]] });
  assert.deepEqual(store.getUsageHistory(), { b: [[3, 4]] });
});

test('with too few readings there is nothing; with enough a closed "Usage history" disclosure draws a bar per day, in words', async () => {
  const windows = [{ label: '5h' }];
  history = async () => ({ [seriesKey('claude', 'a', '5h')]: spread(2) });
  const el = await render(h(UsageHistory, { harness: 'claude', account: 'a', windows, now: () => NOW }));
  assert.equal(el.innerHTML, '', 'no chart, no empty note, no button');

  await act(async () => told[0]({ [seriesKey('claude', 'a', '5h')]: spread(8) }));
  const disclosure = el.querySelector('details.usage-history') as HTMLDetailsElement;
  assert.ok(disclosure);
  assert.equal(disclosure.open, false);
  assert.equal(disclosure.querySelector('summary')?.textContent, 'Usage history');
  assert.equal(el.querySelectorAll('.estimated-cost-day').length, 7);
  const days = el.querySelectorAll('.estimated-cost-day');
  assert.match(days[6].getAttribute('aria-label') ?? '', /^Dec 23: \d+% at most$/);
  assert.equal(days[6].getAttribute('title'), days[6].getAttribute('aria-label'));
  assert.equal(days[0].getAttribute('aria-label'), 'Dec 17: no reading');
  await act(async () => {
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent === '30 days') as HTMLElement).click();
  });
  assert.equal(el.querySelectorAll('.estimated-cost-day').length, 30);
  assert.equal(el.querySelector('button[aria-pressed="true"]')?.textContent, '30 days');
});

test('an account with no plan window has no chart, and neither has one whose windows have no readings', async () => {
  const none = await render(h(UsageHistory, { harness: 'codex', account: 'k', windows: [] }));
  assert.equal(none.innerHTML, '');
  const empty = await render(h(UsageHistory, { harness: 'codex', account: 'k', windows: [{ label: '5h' }] }));
  assert.equal(empty.innerHTML, '');
});

test('a window the history holds nothing of takes no strip and costs the others none', async () => {
  const key = (w: string) => seriesKey('claude', 'a', w);
  history = async () => ({ [key('5h')]: spread(8), [key('Weekly')]: spread(8) });
  const windows = [{ label: '5h' }, { label: '1h' }, { label: 'Weekly' }, { label: 'Weekly Sonnet' }, { label: 'Opus cap' }];
  const el = await render(h(UsageHistory, { harness: 'claude', account: 'a', windows, now: () => NOW }));
  assert.deepEqual(
    Array.from(el.querySelectorAll('.usage-history-label')).map((n) => n.textContent),
    ['5h', 'Weekly'],
  );
  assert.deepEqual(
    historyWindows([{ label: 'x' }, { label: '5h' }], (l) => l === 'x'),
    ['x'],
  );
});

test('a day in words, as the cost chart names it', () => {
  assert.equal(dayWords('2026-12-23'), 'Dec 23');
  assert.equal(dayWords('2026-01-05'), 'Jan 5');
});

const row = (over: object = {}) => ({
  day: dayStem(NOW),
  harness: 'claude',
  model: 'm',
  pay: 'key',
  requests: 1,
  in: 1,
  out: 1,
  cacheRead: 0,
  cacheWrite: 0,
  usd: 1,
  ...over,
});

test("today's spend counts only requests paid with a key, and an agent with no plan also counts those it cannot tell", () => {
  const rows = [
    row({ requests: 2, usd: 0.5 }),
    row({ model: 'n', requests: 3, usd: null }),
    row({ pay: 'plan', usd: 9 }),
    row({ pay: 'gateway', usd: 4 }),
    row({ pay: 'cloud', usd: 5 }),
    row({ pay: 'routed', usd: 6 }),
    row({ pay: 'unknown', requests: 2, usd: 8 }),
    row({ day: '2026-12-01', usd: 7 }),
    row({ harness: 'codex', usd: 3 }),
  ];
  assert.deepEqual(spendToday(rows as never, 'claude', NOW), { usd: 0.5, requests: 5, unpriced: 3 });
  assert.deepEqual(spendToday(rows as never, 'claude', NOW, true), { usd: 8.5, requests: 7, unpriced: 3 });
  // requests of this harness that were all paid another way: no line at all, never "$0.00"
  assert.equal(spendToday([row({ pay: 'gateway' })] as never, 'claude', NOW), null);
  assert.equal(spendToday(rows as never, 'opencode', NOW, true), null);
});

test('a reading is kept for a minute, shared by those who ask at once, and a failed one says nothing', async () => {
  const source = { harness: 'claude', noPlan: false };
  let asked = 0;
  summary = async () => (asked++, { rows: [row({ usd: 0.42 })], rollup: 'ok' });
  assert.equal(spendKit.peekSpend(source, NOW), undefined);
  await Promise.all([spendKit.warmSpend(source, NOW), spendKit.warmSpend(source, NOW)]);
  assert.equal(asked, 1);
  assert.equal(spendKit.peekSpend(source, NOW + 59_000)?.spend?.usd, 0.42);
  // fresh: nothing is asked again; a minute on it is
  await spendKit.warmSpend(source, NOW + 59_000);
  assert.equal(asked, 1);
  assert.equal(spendKit.peekSpend(source, NOW + 60_000), undefined);
  await spendKit.warmSpend(source, NOW + 60_000);
  assert.equal(asked, 2);
  // an agent with no plan is read as its own
  assert.equal(spendKit.peekSpend({ harness: 'claude', noPlan: true }, NOW), undefined);
  summary = async () => {
    throw new Error('ledger off');
  };
  const other = { harness: 'codex', noPlan: false };
  await spendKit.warmSpend(other, NOW);
  assert.equal(spendKit.peekSpend(other, NOW), undefined);
});

test('the line says what was spent as an estimate, what was not counted, and gives no figure when nothing was priced', async () => {
  const priced = await render(h(spendKit.SpendToday, { read: { usd: 0.42, requests: 2, unpriced: 0 } }));
  assert.equal(priced.querySelector('[data-testid=spend-today]')?.textContent, '$0.42');
  assert.match(priced.textContent ?? '', /Estimate at list price/);
  assert.doesNotMatch(priced.textContent ?? '', /Not counted/);
  const part = await render(h(spendKit.SpendToday, { read: { usd: 1, requests: 5, unpriced: 4 } }));
  assert.equal(part.querySelector('[data-testid=spend-today]')?.textContent, '$1.00');
  assert.match(part.textContent ?? '', /Not counted: 4 requests/);
  const none = await render(h(spendKit.SpendToday, { read: { usd: 0, requests: 4, unpriced: 4 } }));
  assert.equal(none.querySelector('[data-testid=spend-today]')?.textContent, '—');
});
