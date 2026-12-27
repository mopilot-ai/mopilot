// Settings → Estimated cost while outside sessions are imported: main's own progress with a Stop, also on a page that comes back,
// and a history that is not whole said so (here and in the ring's spend line).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  setup,
  calls,
  responses,
  resetCtl,
  defaultState,
  useStore,
  render,
  click,
  text,
  button,
  flush,
  act,
} from './support/settings-harness.ts';

await setup();
const { createElement: h } = await import('react');
const { EstimatedCost, importText } = await import('../src/components/pages/settings/EstimatedCost.tsx');
const { warmSpend, peekSpend, SpendToday, forgetSpend } = await import('../src/components/composer/SpendToday.tsx');
await import('../src/lib/native/ledger.ts');

const NOW = new Date(2026, 10, 22, 15, 0, 0).getTime();
const row = {
  day: '2026-11-22',
  harness: 'claude',
  model: 'claude-opus-4-8',
  pay: 'key',
  requests: 1,
  in: 1000,
  out: 100,
  cacheRead: 0,
  cacheWrite: 0,
  usd: 1,
};
const reads = () => calls.filter((c) => c[0] === 'ledger.summary').length;
let tell: ((status: any) => void) | null = null;
let off = 0;

beforeEach(() => {
  resetCtl();
  useStore.setState(defaultState(), true);
  forgetSpend();
  responses['ledger.summary'] = { rows: [row], rollup: 'ok', unread: [] };
  responses['ledger.importStatus'] = { running: false, done: 0, total: 0 };
  responses['ledger.onImporting'] = (cb: (status: any) => void) => {
    tell = cb;
    return () => off++;
  };
});

const line = (host: Element) => text(host.querySelector('[data-testid=estimated-cost-reading]'));
const said = (host: Element) => text(host.querySelector('[data-testid=estimated-cost-imported]'));
const open = async () => {
  const r = await render(h(EstimatedCost, { now: () => NOW }));
  await flush();
  return r;
};

test('a page that comes back shows how far main is, offers Stop, and reads again when it ends', async () => {
  responses['ledger.importStatus'] = { running: true, done: 1204, total: 5172 };
  const { host, unmount } = await open();
  assert.equal(line(host), 'Reading 1,204 of 5,172 sessions');
  assert.equal(button(host, 'Include sessions run outside MoPilot').disabled, true);
  await click(button(host, 'Stop'));
  assert.ok(calls.some((c) => c[0] === 'ledger.stopImport'));
  const before = reads();
  await act(async () => tell?.({ running: true, done: 1300, total: 5172 }));
  assert.equal(line(host), 'Reading 1,300 of 5,172 sessions');
  await act(async () =>
    tell?.({
      running: false,
      done: 1300,
      total: 5172,
      result: { claude: { files: 1, read: 1, failed: 0 }, codex: { files: 0, read: 0, failed: 0 }, stopped: true },
    }),
  );
  await flush();
  assert.equal(line(host), '');
  assert.equal(said(host), 'Stopped. What was read is kept; press again to read the rest.');
  assert.equal(reads(), before + 1);
  assert.equal(button(host, 'Include sessions run outside MoPilot').disabled, false);
  await unmount();
  assert.equal(off, 1);
});

test('a run that failed while the page was away says so, without covering what the page already said', async () => {
  const { host, unmount } = await open();
  await act(async () => tell?.({ running: false, done: 0, total: 0, failed: true }));
  assert.equal(said(host), "Couldn't read Claude Code's and Codex's own sessions.");
  await unmount();
});

test('a press shows that it reads before main has counted, and a history that is not whole is said to be', async () => {
  let finish: (r: any) => void = () => {};
  responses['ledger.importOutside'] = () => new Promise((r) => (finish = r));
  responses['ledger.summary'] = { rows: [row], rollup: 'ok', partial: true };
  const { host, unmount } = await open();
  assert.match(text(host), /Not every outside session is read yet, so totals may be low\./);
  await click(button(host, 'Include sessions run outside MoPilot'));
  assert.equal(line(host), 'Reading sessions…');
  await act(async () => tell?.({ running: true, done: 0, total: 0 }));
  assert.equal(line(host), 'Reading sessions…');
  await act(async () => finish({ refused: 'off' }));
  await flush();
  assert.equal(line(host), '');
  assert.equal(said(host), importText({ refused: 'off' }));
  await unmount();
});

test('asking how far it is, and stopping, may fail without breaking the page', async () => {
  responses['ledger.importStatus'] = () => Promise.reject(new Error('gone'));
  const { host, unmount } = await open();
  assert.equal(line(host), '');
  await act(async () => tell?.({ running: true, done: 1, total: 2 }));
  responses['ledger.stopImport'] = () => Promise.reject(new Error('gone'));
  await click(button(host, 'Stop'));
  await flush();
  assert.ok(
    calls.some((c) => c[0] === 'ledger.stopImport'),
    'asked to stop; neither refusal is an alert',
  );
  assert.equal(host.querySelector('[role=alert]'), null);
  await unmount();
});

test('an answer about how far it is that comes after a telling, or after the page is left, is dropped', async () => {
  let answer: (s: any) => void = () => {};
  responses['ledger.importStatus'] = () => new Promise((r) => (answer = r));
  const first = await open();
  await act(async () => tell?.({ running: true, done: 2, total: 9 }));
  await act(async () => answer({ running: true, done: 1, total: 9 }));
  assert.equal(line(first.host), 'Reading 2 of 9 sessions');
  await first.unmount();
  const second = await open();
  await second.unmount();
  await act(async () => answer({ running: true, done: 1, total: 9 }));
});

test('the ring’s spend line says nothing of outside sessions: none of theirs would count in it', async () => {
  const outside = { ...row, pay: 'unknown' };
  responses['ledger.summary'] = { rows: [row, outside], rollup: 'ok', partial: true };
  const source = { harness: 'claude', noPlan: false };
  await warmSpend(source, NOW);
  const spend = peekSpend(source, NOW)?.spend;
  assert.equal(spend?.requests, row.requests);
  const { host, unmount } = await render(h(SpendToday, { read: spend! }));
  assert.doesNotMatch(text(host), /outside/);
  await unmount();
  // nothing of this harness today: no line at all
  forgetSpend();
  responses['ledger.summary'] = { rows: [outside], rollup: 'ok', partial: true };
  await warmSpend(source, NOW);
  assert.deepEqual(peekSpend(source, NOW), { spend: null });
  forgetSpend();
});

test('the preload declares the import’s calls on main’s channels', () => {
  const bridge = createRequire(import.meta.url)('../electron/bridge/ledger.cjs');
  assert.deepEqual(
    ['importOutside', 'importStatus', 'stopImport', 'onImporting'].map((name) => bridge[name].channel),
    ['ledger:importOutside', 'ledger:importStatus', 'ledger:stopImport', 'ledger:importing'],
  );
});
