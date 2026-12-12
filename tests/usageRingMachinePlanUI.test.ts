// The composer ring of a chat on a machine shows the plan of the login the machine's agent runs on, as its Host reports it, never this Mac's, and never asks this Mac to read it.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { act, createElement as h } from 'react';
import type { Account } from '../src/harness/accounts.ts';
import type { HarnessKind } from '../src/harness/adapter.ts';
import type { HarnessId, Segment } from '../src/harness/types.ts';
import { contextUsageKey } from '../src/store/contextUsage.ts';
import { mockContextModules } from './support/context-kit.ts';
import { fakeStore, one, render, settle } from './support/shell-panels-kit.ts';

const NOW = 1_000_000_000_000;
const store = fakeStore({ runtime: {}, segments: {}, chatConfig: {} });
const ctx = mockContextModules(store, { mockAccountView: false });
let accounts: Account[] = [];
const refreshes: unknown[][] = [];
const opened: unknown[][] = [];

mock.module('../src/session/harness/select.ts', {
  namedExports: {
    useHarnessStatus: (harness: HarnessId) => {
      const active = accounts.find((a) => a.harness === harness);
      return { plan: active?.plan, usage: active?.usage ?? { windows: [] } };
    },
    useHarnessAccounts: (harness: HarnessId) => {
      const matching = accounts.filter((a) => a.harness === harness);
      return { active: matching[0] ?? null, accounts: matching };
    },
    useChatAccount: () => null,
  },
});
mock.module('../src/session/harness/planUsage.ts', {
  namedExports: { refreshPlanUsage: async (harness: HarnessId, reason: string) => void refreshes.push([harness, reason]) },
});
mock.module('../src/store/outputs/pane.ts', { namedExports: { openSessionPane: (...args: unknown[]) => opened.push(args) } });

const { ContextRing } = await import('../src/components/composer/ContextRing.tsx');
const { resetContextSnapshots } = await import('../src/session/useContextSnapshot.ts');
const usageRing = (selection: HarnessKind | null, threadId: string | null = 'chat') => h(ContextRing, { selection, threadId });
const panel = () => one(document.body, '.ctx-popover');
const ON_BOX = { machine: 'box', machineId: 'host:box', pending: false };

const mine: Account = {
  harness: 'claude',
  id: 'local',
  email: 'local@example.com',
  plan: 'Claude Pro',
  kind: 'subscription',
  status: 'ok',
  usage: { windows: [{ label: 'Weekly', usedPercent: 12, resetsAt: null }], at: null, source: 'live' },
  left: null,
  limited: null,
};
const login = (over: object = {}) => ({
  id: 'default',
  label: 'This machine',
  state: 'ok',
  limited: false,
  billing: 'subscription',
  active: true,
  usage: [
    { label: '5h', usedPercent: 40, resetsAt: NOW / 1000 + 3600 },
    { label: 'Weekly', usedPercent: 70, resetsAt: null },
  ],
  ...over,
});
const box = (agent: object) => [
  { id: 'host:box', name: 'box', agents: [{ id: 'claude', label: 'Claude Code', state: 'ready', reason: '', ...agent }] },
];

function session(harness: HarnessId, hostAgent?: string) {
  const segments: Segment[] = [{ harness, nativeId: `${harness}:native`, start: 0, count: null, model: null, handoff: null }];
  store.set({
    segments: { chat: segments },
    chatConfig: hostAgent ? { chat: { hostAgent } } : {},
    runtime: {
      chat: {
        turns: [],
        tokenUsage: { last: { totalTokens: 20_000 }, modelContextWindow: 200_000 },
        tokenUsageOwner: contextUsageKey(segments, 'chat'),
      },
    },
  });
}

function reset() {
  resetContextSnapshots();
  store.set({ runtime: {}, segments: {}, chatConfig: {}, prefs: {} });
  accounts = [mine];
  ctx.hostDraft = null;
  ctx.location = ON_BOX;
  refreshes.length = opened.length = ctx.ignored.length = 0;
}

test("a chat on a machine rings and lists its login there, as the Host reports it: no refresh, no Usage pane, none of this Mac's plan", async () => {
  mock.timers.enable({ apis: ['Date'], now: NOW });
  try {
    reset();
    session('claude');
    ctx.machines = box({ logins: [login()], loginAccount: { email: 'me@box.dev', plan: 'Max' } });
    const r = await render(usageRing('claude'));
    const ring = one(r.host, '.context-ring');
    assert.equal(ring.getAttribute('aria-label'), 'Context: 10% used, 20k of 200k tokens. Plan usage: Weekly · All models, 70% used');
    assert.equal(ring.dataset.usage, 'plan');
    assert.ok(r.host.querySelector('.context-ring-inner'));
    await act(() => ring.click());
    await settle(act);
    // this Mac never reads the machine's login: its Host reports it again with its status
    assert.deepEqual(refreshes, []);
    assert.match(panel().textContent!, /Claude Code usage limits.*me@box\.dev · Max · on box/);
    assert.doesNotMatch(panel().textContent!, /local@example\.com/);
    assert.equal(panel().querySelectorAll('.limit-row').length, 2);
    assert.equal(one(panel(), '[role="meter"][aria-label="Weekly · All models"]').getAttribute('aria-valuenow'), '70');
    assert.equal(panel().querySelector('button[aria-label="Refresh usage"]'), null);
    assert.equal(panel().querySelector('.ctx-limits-foot'), null);
    await r.unmount();
  } finally {
    mock.timers.reset();
  }
});

test('a login the Host reports no usage for says so; an added login is named by its own address', async () => {
  reset();
  session('claude');
  ctx.machines = box({ logins: [login({ usage: undefined })], loginAccount: { name: 'Me' } });
  const r = await render(usageRing('claude'));
  assert.equal(one(r.host, '.context-ring').getAttribute('aria-label'), 'Context: 10% used, 20k of 200k tokens. Plan usage');
  await act(() => one(r.host, '.context-ring').click());
  await settle(act);
  assert.match(panel().textContent!, /Me · on box/);
  assert.match(one(panel(), '.ctx-limits [role="status"]').textContent!, /Usage not reported by box\./);
  await act(() => one(r.host, '.context-ring').click());
  // an added login: its own address, never the CLI's record of the machine's login
  ctx.machines = box({
    logins: [login({ id: 'work', label: 'w@x.com', usage: [{ label: 'Weekly', usedPercent: 5, resetsAt: null }] })],
    loginAccount: { email: 'me@box.dev', plan: 'Max' },
  });
  await r.rerender(usageRing('claude'));
  await act(() => one(r.host, '.context-ring').click());
  await settle(act);
  assert.match(panel().textContent!, /w@x\.com · on box/);
  assert.doesNotMatch(panel().textContent!, /me@box\.dev|Max/);
  await r.unmount();
});

test('no machine plan for a key, a lease, a key login, a signed-out login, an unknown machine or agent, or another agent', async () => {
  reset();
  session('claude');
  const r = await render(usageRing('claude'));
  const label = () => one(r.host, '.context-ring').getAttribute('aria-label');
  for (const agent of [
    { using: 'key', logins: [login()] },
    { using: 'org', logins: [login()] },
    { logins: [login({ billing: 'apiKey' })] },
    { logins: [login({ state: 'signedOut' })] },
    { logins: [login({ active: false }), login({ id: 'two', active: false })] },
    { logins: undefined },
  ]) {
    ctx.machines = box(agent);
    await r.rerender(usageRing('claude'));
    assert.equal(label(), 'Context: 10% used, 20k of 200k tokens', JSON.stringify(agent));
  }
  ctx.machines = [];
  await r.rerender(usageRing('claude'));
  assert.equal(label(), 'Context: 10% used, 20k of 200k tokens');
  // a chat the Host moved to an agent with no Host-reported plan
  ctx.machines = [{ id: 'host:box', name: 'box', agents: [{ id: 'kimi', label: 'Kimi', state: 'ready', reason: '', logins: [login()] }] }];
  session('claude', 'acp:kimi');
  await r.rerender(usageRing('claude'));
  assert.equal(label(), 'Context: 10% used, 20k of 200k tokens');
  // a chat whose segments are not read yet names no agent: no plan until they are
  ctx.machines = box({ logins: [login()] });
  store.set({ segments: {}, chatConfig: {} });
  await r.rerender(usageRing('claude'));
  assert.doesNotMatch(label() ?? '', /Plan usage/);
  // Momo and a chat whose machine is still being found ask for no machine plan
  session('claude');
  ctx.location = { machine: null, pending: true } as any;
  await r.rerender(usageRing('claude'));
  assert.doesNotMatch(label()!, /Plan usage/);
  await r.unmount();
  assert.deepEqual(refreshes, []);
});

test("a new chat on a machine shows the plan of the agent it would start on there, the agent asked for until the machine's readiness is known", async () => {
  reset();
  ctx.machines = box({ logins: [login()] });
  ctx.hostDraft = { want: 'claude', choice: null };
  // Global Auto is a This Mac mode: a remote machine draft still shows the remote agent's plan
  store.set({ prefs: { autoRouteNewChats: 'global' } });
  const r = await render(usageRing(null, null));
  assert.equal(one(r.host, '.context-ring').getAttribute('aria-label'), 'Plan usage: Weekly · All models, 70% used');
  ctx.hostDraft = { want: 'codex', choice: { harness: 'claude' } };
  await r.rerender(usageRing(null, null));
  assert.equal(one(r.host, '.context-ring').getAttribute('aria-label'), 'Plan usage: Weekly · All models, 70% used');
  // Codex there reports no logins yet: nothing to draw for a draft with no reading
  ctx.hostDraft = { want: 'codex', choice: { harness: 'codex' } };
  await r.rerender(usageRing(null, null));
  assert.equal(r.host.querySelector('.context-ring'), null);
  ctx.hostDraft = null;
  await r.rerender(usageRing(null, null));
  assert.equal(r.host.querySelector('.context-ring'), null);
  await r.unmount();
});
