// The menu-bar item's rows from a snapshot: Needs you, Running and each account's plan, cut and worded for a menu (electron/app/menuStatusItems.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { menuStatusItems, resetTime, NEEDS_SHOWN, RUNNING_SHOWN } = require('../electron/app/menuStatusItems.cjs');

const t = (text: string, values: unknown[] = []) => text.replace(/\{(\d)\}/g, (_m, i) => String(values[Number(i)]));
const labels = (items: any[]) => items.map((i) => (i.type === 'separator' ? '-' : i.label));
const find = (items: any[], label: string | RegExp) =>
  items.find((i) => (typeof label === 'string' ? i.label === label : label.test(i.label ?? '')));

const NOW = new Date(2026, 11, 4, 12, 0, 0).getTime();
const sec = (ms: number) => Math.round(ms / 1000);
const win = (over: object = {}) => ({ label: '5h', usedPercent: 38, resetsAt: sec(NOW + 3 * 3600_000), stale: false, ...over });
const account = (over: object = {}) => ({
  harness: 'claude',
  account: 'a',
  label: 'a@x.com',
  status: 'ok',
  state: 'available',
  windows: [win()],
  ...over,
});

function build(over: object = {}) {
  const opened: string[] = [];
  const items = menuStatusItems({
    needs: [],
    running: [],
    usage: [],
    nameOf: (_h: string, a: any) => (a.harness === 'claude' ? 'Claude Code' : a.label),
    openChat: (id: string) => opened.push(`chat:${id}`),
    openUsage: () => opened.push('usage'),
    openApp: () => opened.push('app'),
    now: NOW,
    t,
    ...over,
  });
  return { items, opened };
}

test('nothing to say adds no rows', () => assert.deepEqual(build().items, []));

test('a safe request shows its command with Allow Once, Deny and Open Chat; a held one only opens its chat', () => {
  const answered: string[] = [];
  const { items, opened } = build({
    needs: [
      {
        chatId: 'c1',
        title: 'Fix flaky login',
        quick: { command: 'npm test', folder: '', version: 'v1', allow: () => answered.push('allow'), deny: () => answered.push('deny') },
      },
      { chatId: 'c2', title: `${'long '.repeat(20)}`, quick: null },
    ],
  });
  assert.deepEqual(labels(items).slice(0, 2), ['Needs you', 'Fix flaky login · npm test']);
  assert.equal(items[0].enabled, false);
  assert.ok(items[2].label.endsWith('…') && items[2].label.length <= 40);
  const sub = items[1].submenu;
  assert.deepEqual(labels(sub), ['npm test', '-', 'Allow Once', 'Deny', '-', 'Open Chat']);
  assert.equal(sub[0].enabled, false);
  sub[2].click();
  sub[3].click();
  sub[5].click();
  items[2].click();
  assert.deepEqual(answered, ['allow', 'deny']);
  assert.deepEqual(opened, ['chat:c1', 'chat:c2']);
  assert.equal(labels(items).at(-1), '-');
});

test('a command with its folder says where it runs, the end of a long one', () => {
  const row = (folder: string) =>
    build({ needs: [{ chatId: 'c', title: 'C', quick: { command: 'pwd', folder, version: 'v', allow: () => {}, deny: () => {} } }] })
      .items[1].submenu[1];
  assert.deepEqual([row('/w/app').label, row('/w/app').enabled], ['in /w/app', false]);
  const long = row(`/w/${'deep/'.repeat(30)}app`).label;
  assert.ok(long.startsWith('in …') && long.endsWith('/app') && long.length <= 63);
});

test('long lists are cut with a way into the app', () => {
  const stopped: string[] = [];
  const { items, opened } = build({
    needs: Array.from({ length: NEEDS_SHOWN + 2 }, (_, i) => ({ chatId: `n${i}`, title: `N${i}`, quick: null })),
    running: Array.from({ length: RUNNING_SHOWN + 1 }, (_, i) => ({ chatId: `r${i}`, title: `R${i}`, stop: () => stopped.push(`r${i}`) })),
  });
  find(items, '2 more…').click();
  const running = find(items, `Running ${RUNNING_SHOWN + 1}`).submenu;
  assert.equal(running.length, RUNNING_SHOWN + 1);
  running[0].submenu[0].click();
  running[0].submenu[1].click();
  running.at(-1).click();
  assert.deepEqual(opened, ['app', 'chat:r0', 'app']);
  assert.deepEqual(stopped, ['r0']);
  const short = build({ running: [{ chatId: 'r', title: 'R', stop: () => {} }] }).items;
  assert.equal(find(short, 'Running 1').submenu.length, 1);
});

test('each signed-in account says what is left and when it resets; a lapsed or unread one says so; one with no reader has no row', () => {
  const { items, opened } = build({
    needs: [{ chatId: 'c', title: 'C', quick: null }],
    usage: [
      account(),
      account({
        account: 'b',
        label: 'b@x.com',
        windows: [win({ usedPercent: 100 }), win({ label: 'Weekly', usedPercent: 10, stale: true })],
      }),
      account({ harness: 'codex', status: 'expired', state: 'signin', windows: [] }),
      account({ harness: 'acp', account: 'gemini', label: 'Gemini', state: 'unavailable', windows: [] }),
      account({ harness: 'acp', account: 'new', label: 'Never signed in', status: 'signedOut', state: 'signin', windows: [] }),
      account({ harness: 'acp', account: 'key', label: 'Keyed', state: 'unsupported', windows: [] }),
      account({ harness: 'acp', account: 'off', label: 'Off', status: 'unavailable', state: 'unavailable', windows: [] }),
    ],
  });
  const rows = labels(items);
  assert.equal(rows[2], '-');
  assert.match(rows[3], /^Claude Code · a\*\*\*@x\.com {3}62% left · resets /);
  assert.match(rows[4], /^Claude Code · b\*\*\*@x\.com {3}Limited · resets /);
  assert.equal(rows[5], 'a***@x.com   Sign in needed');
  assert.equal(rows[6], 'Gemini   Usage unavailable');
  assert.equal(rows.length, 8);
  const both = items[4].submenu;
  assert.match(both[1].label, /^Weekly {3}90% left · resets .* · last known$/);
  items[3].click();
  both[0].click();
  items[5].click();
  assert.deepEqual(opened, ['usage', 'usage', 'usage']);
});

test('a reading past its reset is not a figure; a reset in words or none at all is said as it is', () => {
  const one = (windows: object[]) => build({ usage: [account({ windows })] }).items[0];
  assert.equal(one([win({ resetsAt: sec(NOW - 1000) })]).label, 'Claude Code   Refresh needed');
  assert.equal(one([win({ resetsAt: null, resetsText: 'tomorrow' })]).label, 'Claude Code   62% left · resets tomorrow');
  assert.equal(one([win({ resetsAt: null })]).label, 'Claude Code   62% left');
  // the headline is the tightest window still in its period
  assert.match(one([win({ usedPercent: 10 }), win({ label: 'Weekly', usedPercent: 80 })]).label, /20% left/);
  assert.match(one([win({ resetsAt: sec(NOW - 1000), usedPercent: 99 }), win({ label: 'Weekly', usedPercent: 50 })]).label, /50% left/);
  assert.equal(one([]).label, 'Claude Code   Usage unavailable');
  const past = win({ resetsAt: sec(NOW - 1000) });
  assert.equal(one([past, { ...past, label: 'Weekly' }]).label, 'Claude Code   Refresh needed');
});

test('a reset today is a time, within a week a day, later a date', () => {
  assert.match(resetTime(NOW + 3600_000, NOW), /\d/);
  assert.equal(resetTime(NOW + 3 * 86_400_000, NOW), new Date(NOW + 3 * 86_400_000).toLocaleDateString([], { weekday: 'short' }));
  assert.equal(
    resetTime(NOW + 30 * 86_400_000, NOW),
    new Date(NOW + 30 * 86_400_000).toLocaleDateString([], { month: 'short', day: 'numeric' }),
  );
});

test('no row shows a whole address, and rows that would read the same are told apart', () => {
  const names = (usage: object[]) =>
    build({ usage })
      .items.filter((i: any) => i.type !== 'separator')
      .map((i: any) => i.label.split('   ')[0]);
  assert.deepEqual(names([account({ label: 'daniel@gmail.com' }), account({ account: 'b', label: 'dora@gmail.com' })]), [
    'Claude Code · d***@gmail.com (1)',
    'Claude Code · d***@gmail.com (2)',
  ]);
  const acp = (id: string) => account({ harness: 'acp', account: id, label: 'Gemini' });
  assert.deepEqual(names([acp('gemini'), acp('gemini-work')]), ['Gemini · gemini', 'Gemini · gemini-work']);
  assert.deepEqual(names([account({ label: 'Work' }), account({ account: 'b', label: 'Home' })]), [
    'Claude Code · Work',
    'Claude Code · Home',
  ]);
});
