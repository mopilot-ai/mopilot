// The composer ring on a basic harness: the same ring and usage row as a login's, from the plan main reads; windows only some models use never call it out, nothing to meter reads "Usage not available", and the open panel stays when a plan goes away.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';
import { act, createElement as h } from 'react';
import { type Account } from '../src/harness/accounts.ts';
import type { HarnessKind } from '../src/harness/adapter.ts';
import type { HarnessId, Segment, UsageWindow } from '../src/harness/types.ts';
import { contextUsageKey } from '../src/store/contextUsage.ts';
import { mockContextModules } from './support/context-kit.ts';
import { useFakeNative } from './support/ports/native.ts';
import { fakeStore, one, render, settle } from './support/shell-panels-kit.ts';

const _NOW = 1_000_000_000_000;
const store = fakeStore({ runtime: {}, segments: {} });
const ctx = mockContextModules(store, { mockAccountView: false });
let accounts: Account[] = [];
let servingId: string | null = null;
let unpooledWindows: UsageWindow[] = [];
let answer: () => Promise<unknown> = async () => undefined;
const refreshes: unknown[][] = [];
const opened: unknown[][] = [];

mock.module('../src/session/harness/select.ts', {
  namedExports: {
    useHarnessStatus: (harness: HarnessId) => {
      const active = accounts.find((a) => a.harness === harness);
      return { plan: active?.plan, usage: active?.usage ?? { windows: harness === 'codex' ? unpooledWindows : [] } };
    },
    useHarnessAccounts: (harness: HarnessId) => {
      const matching = accounts.filter((a) => a.harness === harness);
      return { active: matching[0] ?? null, accounts: matching };
    },
    useChatAccount: (_harness: HarnessId, id: string | null) => (id && servingId ? { serving: servingId } : null),
  },
});
mock.module('../src/session/harness/planUsage.ts', {
  namedExports: { refreshPlanUsage: (harness: HarnessId, reason: string) => (refreshes.push([harness, reason]), answer()) },
});
mock.module('../src/store/outputs/pane.ts', { namedExports: { openSessionPane: (...args: unknown[]) => opened.push(args) } });

const { ContextRing } = await import('../src/components/composer/ContextRing.tsx');
const { forgetSpend } = await import('../src/components/composer/SpendToday.tsx');
const { resetContextSnapshots } = await import('../src/session/useContextSnapshot.ts');
const usageRing = (selection: HarnessKind | null, threadId: string | null = 'chat') => h(ContextRing, { selection, threadId });
const limit = (label: string, usedPercent: number, resetsAt: number | null = null): UsageWindow => ({ label, usedPercent, resetsAt });
const login = (harness: HarnessId, id: string, windows: UsageWindow[], extra: Partial<Account> = {}): Account => ({
  harness,
  id,
  email: `${id}@example.com`,
  plan: harness === 'claude' ? 'Claude Max' : 'ChatGPT Plus',
  kind: 'subscription',
  status: 'ok',
  usage: { windows, at: null, source: 'live' },
  left: null,
  limited: null,
  ...extra,
});

function session(harness: HarnessId | 'acp:kimi', { id = 'chat', nativeId = `${harness}:native`, used = 20_000 } = {}) {
  const segments: Segment[] = [{ harness, nativeId, start: 0, count: null, model: null, handoff: null }];
  store.set({
    segments: { [id]: segments },
    runtime: {
      [id]: {
        turns: [],
        tokenUsage: { last: { totalTokens: used }, modelContextWindow: 200_000 },
        tokenUsageOwner: contextUsageKey(segments, id),
      },
    },
  });
}

function reset(next: Account[]) {
  resetContextSnapshots();
  store.set({ runtime: {}, segments: {} });
  accounts = next;
  servingId = null;
  unpooledWindows = [];
  ctx.location = { machine: null, pending: false };
  refreshes.length = opened.length = ctx.ignored.length = 0;
  answer = async () => undefined;
}

const panel = () => one(document.body, '.ctx-popover');

/** the bridge keeps answering with what the window already holds */
const basicBridge = { acp: { usage: async () => store.get().basicUsage } };

const basic = (windows: UsageWindow[], extra: Record<string, unknown> = {}) => ({
  windows,
  at: Date.now(),
  attemptedAt: Date.now(),
  fetchState: 'success' as const,
  fetchError: null,
  plan: null,
  ...extra,
});

test("a basic harness's plan draws the same ring and row as a login's, and Refresh reads it", async (t) => {
  const native = useFakeNative(t, basicBridge);
  reset([]);
  const local = { kimi: { days: 30, tokens: 500, costUsd: null, at: Date.now() } };
  store.set({ basicUsage: { readable: ['kimi'], partial: [], usage: { kimi: basic([limit('5h', 40)], { plan: 'Kimi Pro' }) }, local } });
  // a draft: the plan alone draws the ring
  const r = await render(usageRing('acp:kimi', null));
  const ring = one(r.host, '.context-ring');
  assert.equal(ring.getAttribute('aria-label'), 'Plan usage: 5-hour limit, 40% used');
  await act(() => ring.click());
  await settle(act);
  assert.equal(one(panel(), '.ctx-limits .ctx-title').textContent, 'Kimi Code usage limits');
  assert.deepEqual(
    [...panel().querySelectorAll('.ctx-limits > .ctx-sub')].map((e) => e.textContent),
    ['Kimi Pro', 'Last 30 days · 500 tokens'],
  );
  assert.equal(one(panel(), '.usage-limit-value').textContent, '40% used');
  assert.equal(panel().querySelector('[role="status"]'), null);
  native.calls.length = 0;
  await act(() => one(panel(), 'button[aria-label="Refresh usage"]').click());
  await settle(act);
  assert.deepEqual(native.callsTo('acp.usage'), [['kimi', 'now']]);
  // a login's refresh was never asked
  assert.deepEqual(refreshes, []);
  await r.unmount();
});

test("a chat's own basic session shows its plan only once a harness is picked; windows only some models use never call it out", async (t) => {
  useFakeNative(t, basicBridge);
  reset([]);
  session('acp:kimi', { nativeId: 'acp:antigravity:s' });
  store.exports.__basic = 'antigravity';
  t.after(() => (store.exports.__basic = null));
  store.set({
    basicUsage: { readable: ['antigravity'], partial: ['antigravity'], usage: { antigravity: basic([limit('Gemini models · 5h', 100)]) } },
  });
  // no harness picked yet: the session's context alone, no plan limits
  const r = await render(usageRing(null));
  const ring = one(r.host, '.context-ring');
  assert.equal(ring.getAttribute('aria-label'), 'Context: 10% used, 20k of 200k tokens');
  assert.equal(r.host.querySelector('.context-ring-alert'), null);
  assert.equal(ring.dataset.usage, undefined);
  await act(() => ring.click());
  await settle(act);
  assert.equal(panel().querySelector('.usage-limit-value'), null);
  await act(() => ring.click());
  await settle(act);
  // picked: the basic harness's own windows, with the partial note
  await r.rerender(usageRing('acp:antigravity'));
  await act(() => one(r.host, '.context-ring').click());
  await settle(act);
  assert.equal(one(panel(), '.usage-limit-value').textContent, '100% used');
  await r.unmount();
  // with no context yet it still offers the windows, claiming nothing on the ring
  reset([]);
  store.set({
    basicUsage: { readable: ['antigravity'], partial: ['antigravity'], usage: { antigravity: basic([limit('Gemini models · 5h', 100)]) } },
  });
  const draft = await render(usageRing('acp:antigravity', null));
  assert.equal(one(draft.host, '.context-ring').getAttribute('aria-label'), 'Usage details');
  assert.equal(draft.host.querySelector('.context-ring-fill'), null);
  await draft.unmount();
});

test('nothing to meter reads "Usage not available" with the reason, and draws no ring of its own; a machine harness is no basic one', async (t) => {
  const native = useFakeNative(t, basicBridge);
  reset([]);
  const gone = basic([], { fetchState: 'unavailable', fetchError: 'No OpenCode Go plan to meter' });
  store.set({ basicUsage: { readable: ['opencode'], usage: { opencode: gone } } });
  const draft = await render(usageRing('acp:opencode', null));
  assert.equal(draft.host.querySelector('.context-ring'), null);
  // a composer being there starts no read of the agent's CLI
  assert.deepEqual(native.callsTo('acp.usage'), []);
  await draft.unmount();
  session('acp:kimi', { nativeId: 'acp:opencode:s' });
  store.set({ basicUsage: { readable: ['opencode'], usage: { opencode: gone } } });
  const r = await render(usageRing('acp:opencode'));
  await act(() => one(r.host, '.context-ring').click());
  await settle(act);
  assert.equal(one(panel(), '.ctx-limits [role="status"]').textContent, 'Usage not available · No OpenCode Go plan to meter');
  await r.unmount();
  const machine = await render(usageRing('acp:host-claude' as HarnessKind));
  await act(() => one(machine.host, '.context-ring').click());
  await settle(act);
  assert.equal(panel().querySelector('.ctx-limits'), null);
  await machine.unmount();
});

test('a plan that goes away leaves the open panel open', async () => {
  reset([login('claude', 'lapsing', [])]);
  session('claude');
  const r = await render(usageRing('claude'));
  await act(() => one(r.host, '.context-ring').click());
  await settle(act);
  assert.ok(panel().querySelector('.ctx-limits'));
  accounts = [login('claude', 'lapsing', [], { status: 'expired' })];
  await r.rerender(usageRing('claude'));
  assert.equal(panel().querySelector('.ctx-limits'), null);
  assert.equal(one(r.host, '.context-ring').getAttribute('aria-expanded'), 'true');
  await r.unmount();
});

test("a key's panel and a plan-less agent's say what was spent today, an estimate from the ledger", async (t) => {
  const today = new Date();
  const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const row = (harness: string, usd: number) => ({
    day,
    harness,
    model: 'm',
    pay: 'key',
    requests: 1,
    in: 1,
    out: 1,
    cacheRead: 0,
    cacheWrite: 0,
    usd,
  });
  forgetSpend();
  const hover = async (el: Element) => {
    await act(async () => {
      el.dispatchEvent(new window.Event('pointerover', { bubbles: true }) as never);
    });
    await settle(act);
  };
  const native = useFakeNative(t, {
    ...basicBridge,
    ledger: { summary: async () => ({ rows: [row('claude', 1.5), row('opencode', 0.25)], rollup: 'ok' }) },
  });
  reset([login('claude', 'k', [], { kind: 'apiKey', plan: 'API key' })]);
  session('claude');
  const key = await render(usageRing('claude'));
  await hover(one(key.host, '.context-ring'));
  await act(() => one(key.host, '.context-ring').click());
  await settle(act);
  assert.equal(one(panel(), '[data-testid="spend-today"]').textContent, '$1.50');
  assert.equal(panel().querySelector('.limit-row-bar'), null, 'a key has no plan windows');
  assert.deepEqual(native.callsTo('ledger.summary'), [[{ from: day, to: day }]]);
  await key.unmount();
  // a plan login shows its limits and no spend, and nothing is asked of the ledger for it
  reset([login('claude', 'p', [limit('5h', 10)])]);
  session('claude');
  native.calls.length = 0;
  const plan = await render(usageRing('claude'));
  await hover(one(plan.host, '.context-ring'));
  await act(async () => {
    one(plan.host, '.context-ring').dispatchEvent(new window.FocusEvent('focusin', { bubbles: true }) as never);
  });
  assert.deepEqual(native.callsTo('ledger.summary'), []);
  await act(() => one(plan.host, '.context-ring').click());
  await settle(act);
  assert.equal(panel().querySelector('[data-testid="spend-today"]'), null);
  await plan.unmount();
  // an agent with nothing to meter shows its spend beside the reason
  reset([]);
  store.set({
    basicUsage: { readable: ['opencode'], usage: { opencode: basic([], { fetchState: 'unavailable', fetchError: 'No plan' }) } },
  });
  session('acp:kimi', { nativeId: 'acp:opencode:s' });
  const agent = await render(usageRing('acp:opencode'));
  await hover(one(agent.host, '.context-ring'));
  await act(() => one(agent.host, '.context-ring').click());
  await settle(act);
  assert.equal(one(panel(), '[data-testid="spend-today"]').textContent, '$0.25');
  await agent.unmount();
  // a panel opened before the line was read stays as it was: it never grows; the next one has it
  forgetSpend();
  reset([login('claude', 'k', [], { kind: 'apiKey', plan: 'API key' })]);
  session('claude');
  const early = await render(usageRing('claude'));
  await act(() => one(early.host, '.context-ring').click());
  await settle(act);
  assert.equal(panel().querySelector('[data-testid="spend-today"]'), null);
  await early.unmount();
  const later = await render(usageRing('claude'));
  await act(() => one(later.host, '.context-ring').click());
  await settle(act);
  assert.equal(one(panel(), '[data-testid="spend-today"]').textContent, '$1.50');
  await later.unmount();
  // only requests of this agent today: a harness with none shows no line, never $0.00
  forgetSpend();
  reset([login('claude', 'k', [], { kind: 'apiKey', plan: 'API key' })]);
  store.set({ segments: {}, runtime: {} });
  session('acp:kimi', { nativeId: 'acp:kimi:s' });
  const quiet = await render(usageRing('acp:kimi'));
  // focusing the ring reads the line too
  await act(async () => {
    one(quiet.host, '.context-ring').dispatchEvent(new window.FocusEvent('focusin', { bubbles: true }) as never);
  });
  await settle(act);
  assert.equal(native.callsTo('ledger.summary').length > 0, true);
  await act(() => one(quiet.host, '.context-ring').click());
  await settle(act);
  assert.equal(panel().querySelector('[data-testid="spend-today"]'), null);
  await quiet.unmount();
});
