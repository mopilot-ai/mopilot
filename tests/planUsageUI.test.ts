// The side pane's plan limits: each harness's logins with their windows and resets, the chat's own login and the new chats' one marked, a line only where the meters can't say it (a lapsed login, a key, an old reading), what shows with no login, and reading every harness again when shown and on Refresh.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { render, one, settle } from './support/shell-panels-kit.ts';
import { createElement as h, act } from 'react';

const views: Record<string, any> = {};
const refreshes: unknown[][] = [];
let answer: (harness: string) => Promise<unknown> = async () => undefined;
mock.module('../src/session/harness/useAccountView.ts', { namedExports: { useAccountView: (harness: string) => views[harness] } });
mock.module('../src/session/harness/planUsage.ts', {
  namedExports: { refreshPlanUsage: (harness: string, reason: string) => (refreshes.push([harness, reason]), answer(harness)) },
});
const chat: { family: string; basic: string | null; account: { id: string } | null; asked: unknown[] } = {
  family: 'claude',
  basic: null,
  account: null,
  asked: [],
};
mock.module('../src/store/chats.ts', { namedExports: { chatFamily: () => chat.family, chatBasicHarness: () => chat.basic } });
mock.module('../src/session/harness/chatAccountView.ts', {
  namedExports: { useChatAccountView: (harness: string, id: string) => ((chat.asked = [harness, id]), { account: chat.account }) },
});
// a basic agent's plan as main read it (its view: tests/basicUsageView.test.ts); none by default
const basicViews: Record<string, any> = {};
const basicRefreshes: unknown[][] = [];
mock.module('../src/session/harness/basicUsage.ts', {
  namedExports: {
    useBasicUsage: (id: string) => basicViews[id] ?? null,
    refreshBasicUsage: async (...a: unknown[]) => void basicRefreshes.push(a),
  },
});
const { PlanUsage } = await import('../src/components/panels/PlanUsage.tsx');

const view = (harness: string, label: string, accounts: any[]) => ({ harness, label, accounts });
const row = (key: string, p: Record<string, unknown> = {}) => ({
  key,
  account: { id: key.split(':')[1] },
  name: `${key}@example.com`,
  plan: null,
  status: { text: '62% left', tone: 'ok' },
  windows: [],
  active: false,
  ...p,
});
const w = (label: string, usedPercent: number, resetsAt: number | null = null) => ({ label, usedPercent, resetsAt });

test('every login of each harness, with its plan, which one is in use, and each window with its reset', async () => {
  const soon = Date.now() / 1000 + 2 * 3600;
  views.claude = view('claude', 'Claude Code', [
    row('claude:default', { plan: 'Claude Max', active: true, windows: [w('5h', 38, soon), w('Weekly', 20), w('Weekly Opus', 5)] }),
    // a key bills per use: no meters, so its line says so
    row('claude:key', { name: 'API key', status: { text: 'Billed per token', tone: 'muted' } }),
  ]);
  views.codex = view('codex', 'Codex', [
    // an old reading keeps its meters and says how old it is
    row('codex:a', { plan: 'ChatGPT Pro', windows: [w('5h', 90)], status: { text: '10% left · updated 30m ago', tone: 'muted' } }),
    row('codex:b', { status: { text: 'Sign-in expired', tone: 'warn' } }),
  ]);
  refreshes.length = 0;
  const r = await render(h(PlanUsage, { threadId: 't' }));
  await settle(act);
  assert.deepEqual(refreshes, [
    ['codex', 'surface'],
    ['claude', 'surface'],
  ]);
  const groups = [...r.host.querySelectorAll<HTMLElement>('.plan-usage-harness')];
  assert.deepEqual(
    groups.map((g) => [g.getAttribute('aria-label'), one(g, 'h4').textContent]),
    [
      ['Claude Code plan limits', 'Claude Code'],
      ['Codex plan limits', 'Codex'],
    ],
  );
  const main = one(r.host, '[data-account="claude:default"]');
  assert.equal(one(main, '.plan-usage-who').textContent, 'claude:default@example.comClaude MaxNew chats');
  assert.equal(main.querySelector('.plan-usage-status'), null);
  assert.deepEqual(
    [...main.querySelectorAll('.limit-meta')].map((m) => m.textContent),
    ['5h62% left', 'Weekly80% left', 'Weekly Opus95% left'],
  );
  assert.match(one(main, '.limit-reset').textContent!, /^Resets in (1h 59m|2h 0m) · /);
  const key = one(r.host, '[data-account="claude:key"]');
  assert.equal(one(key, '.plan-usage-status').textContent, 'Billed per token');
  assert.equal(key.querySelector('.acct-limits'), null);
  assert.equal(one(r.host, '[data-account="codex:a"] .plan-usage-status').textContent, '10% left · updated 30m ago');
  const expired = one(r.host, '[data-account="codex:b"] .plan-usage-status');
  assert.equal([expired.textContent, expired.dataset.tone].join('|'), 'Sign-in expired|warn');
  await r.unmount();
});

test('Refresh reads every harness again for a new reading, and one that fails leaves what is shown', async () => {
  views.claude = view('claude', 'Claude Code', [row('claude:default', { windows: [w('5h', 10)] })]);
  views.codex = view('codex', 'Codex', []);
  const r = await render(h(PlanUsage, { threadId: 't' }));
  await settle(act);
  refreshes.length = 0;
  answer = async (harness) => (harness === 'codex' ? Promise.reject(new Error('offline')) : undefined);
  await act(async () => one(r.host, 'button[aria-label="Refresh usage"]').click());
  await settle(act);
  assert.deepEqual(refreshes, [
    ['codex', 'now'],
    ['claude', 'now'],
  ]);
  // a harness with no login has no group
  assert.equal(r.host.querySelectorAll('.plan-usage-harness').length, 1);
  assert.equal(r.host.querySelectorAll('.acct-limit').length, 1);
  answer = async () => undefined;
  await r.unmount();
});

test('with no login on either harness it says how to get limits shown', async () => {
  views.claude = view('claude', 'Claude Code', []);
  views.codex = view('codex', 'Codex', []);
  const r = await render(h(PlanUsage, { threadId: 't' }));
  await settle(act);
  assert.equal(r.host.querySelector('.plan-usage-harness'), null);
  assert.equal(one(r.host, 'p').textContent, 'Sign in with a subscription plan to see its limits here.');
  await r.unmount();
});

test("the chat's own login is marked on its harness only; a basic harness's chat marks none", async () => {
  views.claude = view('claude', 'Claude Code', [row('claude:default', { active: true }), row('claude:b')]);
  views.codex = view('codex', 'Codex', [row('codex:b', { active: true })]);
  const marks = (host: HTMLElement) =>
    [...host.querySelectorAll<HTMLElement>('.plan-usage-account')].map(
      (e) => `${e.dataset.account}:${one(e, '.plan-usage-who').textContent}`,
    );
  // a Claude chat pinned to b: b is this chat's, the default stays the new chats'
  Object.assign(chat, { family: 'claude', account: { id: 'b' } });
  let r = await render(h(PlanUsage, { threadId: 't' }));
  assert.deepEqual(chat.asked, ['claude', 't']);
  assert.deepEqual(marks(r.host), [
    'claude:default:claude:default@example.comNew chats',
    'claude:b:claude:b@example.comThis chat',
    'codex:b:codex:b@example.comNew chats',
  ]);
  await r.unmount();
  // an ACP chat runs on no login here
  Object.assign(chat, { family: 'acp', basic: 'kimi', account: { id: 'b' } });
  r = await render(h(PlanUsage, { threadId: 't' }));
  assert.deepEqual(chat.asked, ['codex', 't']);
  assert.equal(r.host.textContent!.includes('This chat'), false);
  await r.unmount();
  // a chat with no login known marks none either
  Object.assign(chat, { family: 'codex', basic: null, account: null });
  r = await render(h(PlanUsage, { threadId: 't' }));
  assert.equal(r.host.textContent!.includes('This chat'), false);
  await r.unmount();
});

test("a basic agent's chat says its plan limits are the agent's own, beside any logins or alone", async () => {
  views.claude = view('claude', 'Claude Code', [row('claude:default', { windows: [w('5h', 10)] })]);
  views.codex = view('codex', 'Codex', []);
  Object.assign(chat, { family: 'acp', basic: 'kimi', account: null });
  let r = await render(h(PlanUsage, { threadId: 't' }));
  await settle(act);
  const line = one(r.host, '.plan-usage-basic');
  assert.equal(
    [line.dataset.harness, line.textContent].join('|'),
    "kimi|Kimi Code doesn't share its plan limits with MoPilot, so this chat's aren't shown.",
  );
  // the logins' meters still show: the user may switch the chat to one
  assert.equal(r.host.querySelectorAll('.plan-usage-harness').length, 1);
  await r.unmount();
  // with no login anywhere it doesn't also ask for a sign-in; an agent the registry doesn't know is named by its id
  views.claude = view('claude', 'Claude Code', []);
  Object.assign(chat, { basic: 'someagent' });
  r = await render(h(PlanUsage, { threadId: 't' }));
  await settle(act);
  assert.deepEqual(
    [...r.host.querySelectorAll('p')].map((p) => p.textContent),
    ["someagent doesn't share its plan limits with MoPilot, so this chat's aren't shown."],
  );
  await r.unmount();
  // Claude Code or Codex on a machine is no basic agent: its chat has no such line, and a sign-in is asked for as usual
  for (const host of ['host-claude', 'host-codex']) {
    Object.assign(chat, { basic: host });
    r = await render(h(PlanUsage, { threadId: 't' }));
    await settle(act);
    assert.equal(r.host.querySelector('.plan-usage-basic'), null, host);
    assert.equal(one(r.host, 'p').textContent, 'Sign in with a subscription plan to see its limits here.');
    await r.unmount();
  }
  Object.assign(chat, { family: 'claude', basic: null });
});

test('a basic agent MoPilot reads shows its own meters, or why there are none, and Refresh reads it too', async () => {
  views.claude = view('claude', 'Claude Code', []);
  views.codex = view('codex', 'Codex', []);
  Object.assign(chat, { family: 'acp', basic: 'kimi', account: null });
  basicViews.kimi = { readable: true, windows: [w('5h', 38), w('Weekly', 10)], short: '62% left', status: null };
  let r = await render(h(PlanUsage, { threadId: 't' }));
  await settle(act);
  const group = one(r.host, '.plan-usage-harness[data-harness="kimi"]');
  assert.equal(group.getAttribute('aria-label'), 'Kimi Code plan limits');
  assert.equal(one(group, 'h4').textContent, 'Kimi Code');
  assert.equal(one(group, '.plan-usage-name').textContent, 'Kimi Code');
  assert.equal(one(group, '.plan-usage-plan').textContent, 'This chat');
  assert.equal(group.querySelector('.plan-usage-status'), null);
  assert.deepEqual([...group.querySelectorAll('.acct-limit, .limit-row')].length > 0, true, 'its windows are drawn as meters');
  // no sign-in is asked for: the agent's own plan is shown
  assert.equal(r.host.querySelector('p'), null);
  refreshes.length = 0;
  basicRefreshes.length = 0;
  await act(async () => (one(r.host, 'button[aria-label="Refresh usage"]') as HTMLButtonElement).click());
  assert.deepEqual(basicRefreshes, [['kimi', 'now']]);
  assert.deepEqual(refreshes, [
    ['codex', 'now'],
    ['claude', 'now'],
  ]);
  await r.unmount();
  // nothing to meter: its reason in place of the meters
  basicViews.kimi = { readable: true, windows: [], short: null, status: { text: 'Not signed in to Kimi Code', tone: 'ok' } };
  r = await render(h(PlanUsage, { threadId: 't' }));
  await settle(act);
  const status = one(r.host, '.plan-usage-harness .plan-usage-status');
  assert.deepEqual([status.textContent, status.dataset.tone], ['Not signed in to Kimi Code', 'ok']);
  await r.unmount();
  // a quota notice on an agent MoPilot can't read still shows its reset
  basicViews.kimi = {
    readable: false,
    windows: [],
    short: 'Out · resets in 1h',
    status: { text: 'Out of usage · resets in 1h', tone: 'warn' },
  };
  r = await render(h(PlanUsage, { threadId: 't' }));
  await settle(act);
  assert.equal(one(r.host, '.plan-usage-harness .plan-usage-status').textContent, 'Out of usage · resets in 1h');
  await r.unmount();
  // a chat on no basic agent reads none
  delete basicViews.kimi;
  Object.assign(chat, { family: 'claude', basic: null });
  basicRefreshes.length = 0;
  r = await render(h(PlanUsage, { threadId: 't' }));
  await settle(act);
  await act(async () => (one(r.host, 'button[aria-label="Refresh usage"]') as HTMLButtonElement).click());
  assert.deepEqual(basicRefreshes, []);
  await r.unmount();
});
