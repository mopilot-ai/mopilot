// Harness-scoped paid-access limit offers (src/session/harness/billing.ts) stay quiet under Global Auto and when another
// harness is focused, and fire once the user focuses or switches toward that harness.
import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { called, fx, reset, sessionsChanged, tick } from './support/harness-logic-fakes.ts';
import { autoModeFor, noticeFamily } from '../shared/autoRoute.mjs';

mock.module(new URL('../src/session/harness/claude.ts', import.meta.url).href, {
  namedExports: {
    recheckClaude: async () => {},
    ...Object.fromEntries(
      ['addClaudeAccount', 'pinClaudeChat', 'reloginClaudeAccount', 'removeClaudeAccount', 'switchClaudeAccount'].map((n) => [n, () => {}]),
    ),
  },
});
const billing = await import('../src/session/harness/billing.ts');

const future = () => Math.floor(Date.now() / 1000) + 3600;
const fire = () => fx.listeners.forEach((l) => l(fx.state, fx.state));
const seg = (harness: string, nativeId: string) => ({ harness, nativeId, start: 0, count: null, model: null, handoff: null });

const claudeExhausted = (resetsAt: number) => {
  fx.mopilot.signedIn = true;
  fx.state.claude.status = {
    state: 'ready',
    usage: { windows: [{ label: '5h', usedPercent: 100, resetsAt }], at: Date.now() },
  };
  fx.state.claudeAccounts = { active: 'max', autoSwitch: true, accounts: [{ id: 'max', loggedIn: true }] };
};

const codexExhausted = (resetsAt: number) => {
  const limits = { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt }, at: Date.now() };
  Object.assign(fx.state, {
    conn: 'ready',
    rateLimits: { rateLimits: limits },
    account: { type: 'chatgpt' },
    accounts: {
      active: 'sub',
      autoSwitch: true,
      accounts: [
        { id: 'sub', kind: 'chatgpt', status: 'ok', limits },
        { id: 'credits', kind: 'apiKey', status: 'ok', mopilot: true },
      ],
    },
  });
};

let stop: (() => void) | undefined;

beforeEach(async () => {
  stop?.();
  stop = undefined;
  reset();
  fx.native.claude = { apiKey: async () => ({ mode: 'subscription', set: false }) };
  stop = billing.startLimitWatch();
  await tick();
});

test('original repro: Global Auto on new chat suppresses Claude Code and Codex paid-access limit toasts until the user picks that harness', () => {
  fx.state.route = { name: 'home' };
  fx.state.newChatFamily = 'claude';
  fx.state.prefs.autoRouteNewChats = 'global';
  claudeExhausted(future() + 100);
  codexExhausted(future() + 101);
  fire();
  assert.equal(called('toast').length, 0, 'Global Auto owns no single harness');

  // switching to Harness Auto on Claude Code puts Claude Code in play without having burned the offer key
  fx.state.prefs.autoRouteNewChats = 'harness';
  fire();
  assert.equal(called('toast').length, 1);
  assert.equal(called('toast')[0][0], 'Claude Code has reached its subscription limit');
  assert.equal(called('toast')[0][2].action.label, 'Continue on MoPilot credits');

  // switching to Codex manual mode puts Codex in play and offers once
  fx.state.prefs.autoRouteNewChats = null;
  fx.state.newChatFamily = 'codex';
  fire();
  assert.equal(called('toast').length, 2);
  assert.equal(called('toast')[1][0], 'Codex has reached its subscription limit');
});

test('existing chats suppress active-account limit toasts under Global Auto, another harness, or ACP, and fire on pending switch', () => {
  claudeExhausted(future() + 200);
  fx.state.segments = {
    c1: [seg('claude', 'claude:1')],
    x1: [seg('codex', 'x1')],
    a1: [seg('acp', 'acp:kimi:1')],
  };

  // Global Auto on a Claude chat stays quiet
  fx.state.route = { name: 'thread', id: 'c1' };
  fx.state.chatConfig = { c1: { autoRoute: 'global' } };
  fire();
  // Codex chat and ACP chat stay quiet for Claude's active account
  fx.state.route = { name: 'thread', id: 'x1' };
  fire();
  fx.state.route = { name: 'thread', id: 'a1' };
  fire();
  assert.equal(called('toast').length, 0);

  // unrelated session patch on x1 without a pending switch change does nothing
  fx.state.route = { name: 'thread', id: 'x1' };
  sessionsChanged();
  assert.equal(called('toast').length, 0);

  // starting a pending switch from Codex chat x1 toward Claude Code puts Claude Code in play
  fx.sessions.x1 = { pendingSwitch: { harness: 'claude', model: null } };
  sessionsChanged();
  assert.equal(called('toast').length, 1);
  assert.equal(called('toast')[0][0], 'Claude Code has reached its subscription limit');
});

test('Global Auto stays quiet during an auto-routed harness switch (session.switching) and follows split-pane focus', () => {
  claudeExhausted(future() + 250);
  fx.state.segments = {
    x1: [seg('codex', 'x1')],
    c1: [seg('claude', 'claude:split-1')],
  };
  // mid-turn Global Auto switch onto Claude Code still owns no single harness
  fx.state.route = { name: 'thread', id: 'x1' };
  fx.state.chatConfig = { x1: { autoRoute: 'global' } };
  fx.sessions.x1 = { switching: { harness: 'claude', model: null } };
  sessionsChanged();
  fire();
  assert.equal(called('toast').length, 0);

  // split pane showing a Claude chat beside a Global Auto primary pane stays quiet until the Claude pane is focused
  fx.state.split = { panes: [{ chatId: 'c1', weight: 1 }], focus: 'primary', primaryWeight: 1 };
  fire();
  assert.equal(called('toast').length, 0);
  fx.state.split = { panes: [{ chatId: 'c1', weight: 1 }], focus: 'c1', primaryWeight: 1 };
  fire();
  assert.equal(called('toast').length, 1);
  assert.equal(called('toast')[0][0], 'Claude Code has reached its subscription limit');
});

test('a pinned non-Global-Auto chat on the active account still gets its pinned offer while unfocused or under Global Auto', () => {
  const CL = 'claude:pinned-active';
  fx.state.route = { name: 'home' };
  fx.state.newChatFamily = 'claude';
  fx.state.prefs.autoRouteNewChats = 'global';
  fx.mopilot.signedIn = true;
  fx.state.claude.status = {
    state: 'ready',
    usage: { windows: [{ label: '5h', usedPercent: 100, resetsAt: future() + 275 }], at: Date.now() },
  };
  fx.state.claudeAccounts = {
    active: 'a',
    autoSwitch: false,
    accounts: [{ id: 'a', loggedIn: true, email: 'a@x' }],
  };
  fx.state.claudeUsage = { a: { windows: [{ label: '5h', usedPercent: 100, resetsAt: future() + 275 }], source: 'live', at: Date.now() } };
  fx.state.claudeChats = { [CL]: { id: 'a', pinned: true } };
  fx.state.runtime = { [CL]: {} };
  fx.state.segments = { [CL]: [seg('claude', CL)] };
  fx.state.prefs.limitAsk = { claude: true };
  fire();
  assert.equal(called('toast').length, 1);
  assert.equal(called('toast')[0][0], 'Claude Code (a@x, pinned to a chat) has reached its subscription limit');
});

test('a pinned chat on Global Auto does not trigger the pinned-account paid-access offer', () => {
  const CL = 'claude:pinned-global';
  fx.state.route = { name: 'home' };
  fx.state.newChatFamily = 'codex';
  fx.mopilot.signedIn = true;
  fx.state.claude.status = { state: 'ready', usage: { windows: [{ label: '5h', usedPercent: 10, resetsAt: future() }] } };
  fx.state.claudeAccounts = {
    active: 'a',
    autoSwitch: false,
    accounts: [
      { id: 'a', loggedIn: true, email: 'a@x' },
      { id: 'b', loggedIn: true, email: 'b@x' },
    ],
  };
  fx.state.claudeUsage = { b: { windows: [{ label: '5h', usedPercent: 100, resetsAt: future() + 300 }], source: 'live', at: Date.now() } };
  fx.state.claudeChats = { [CL]: { id: 'b', pinned: true } };
  fx.state.runtime = { [CL]: {} };
  fx.state.segments = { [CL]: [seg('claude', CL)] };
  fx.state.chatConfig = { [CL]: { autoRoute: 'global' } };
  fx.state.prefs.limitAsk = { claude: true };
  fire();
  assert.equal(called('toast').length, 0);

  // leaving Global Auto makes that pinned chat eligible
  fx.state.chatConfig = { [CL]: { autoRoute: null } };
  fire();
  assert.equal(called('toast').length, 1);
  assert.equal(called('toast')[0][0], 'Claude Code (b@x, pinned to a chat) has reached its subscription limit');
});

test('A5: startLimitWatch cleanup detaches both store and session listeners and supports Strict Mode re-mount', async () => {
  assert.equal(typeof stop, 'function');
  stop!();
  stop = undefined;
  fx.state.route = { name: 'home' };
  fx.state.newChatFamily = 'claude';
  claudeExhausted(future() + 400);
  fire();
  fx.state.route = { name: 'thread', id: 'x2' };
  fx.sessions.x2 = { pendingSwitch: { harness: 'claude', model: null } };
  sessionsChanged();
  assert.equal(called('toast').length, 0);
  // Strict Mode second mount works cleanly with a single active subscription
  stop = billing.startLimitWatch();
  await tick();
  fx.state.route = { name: 'home' };
  fire();
  assert.equal(called('toast').length, 1);
});

test('B1/B3/I1/I4: autoModeFor and noticeFamily handle missing state, prototype keys, and distinguish global Auto from harness Auto and manual', () => {
  assert.equal(autoModeFor(null, null), null);
  assert.equal(autoModeFor('c1', undefined), null);
  assert.equal(autoModeFor('toString', { chatConfig: {} }), null);
  assert.equal(noticeFamily(null, 'claude', {}), 'claude');
  assert.equal(noticeFamily(null, 'claude', { prefs: { autoRouteNewChats: 'global' } }), null);
  assert.equal(noticeFamily(null, 'claude', { prefs: { autoRouteNewChats: 'harness' } }), 'claude');
  assert.equal(noticeFamily('c1', 'codex', { chatConfig: { c1: { autoRoute: 'global' } } }), null);
  assert.equal(noticeFamily('c1', 'codex', { chatConfig: { c1: { autoRoute: 'harness' } } }), 'codex');
  assert.equal(noticeFamily('a1', 'acp', { chatConfig: {} }), 'acp');
});
