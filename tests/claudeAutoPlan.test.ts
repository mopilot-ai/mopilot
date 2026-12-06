// An Auto chat on Claude Code prefers a signed-in subscription login to pay-per-use billing (a key, MoPilot credits, a cloud
// account or a Console login), unless the user turned it off in Settings → General: which login takes it
// (identity/contract/switch.cjs autoPlanLogin), how the chat's Auto mode and the preference are read (harness/claude/own.cjs),
// that a turn asks its session for the plan, and that preflight leaves it alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { autoPlanLogin } = require('../electron/identity/contract/switch.cjs');
const { SessionStore } = require('../electron/session/state.cjs');
const { ClaudeAdapter } = require('../electron/harness/claude/adapter.cjs');
const { claudePreflight, claudeInAuto, noteAutoTurn } = require('../electron/harness/claude/own.cjs');
const { turnBilling } = require('../electron/harness/claude/turnBilling.cjs');

const NOW = 10_000;
const sub = (id: string, extra: any = {}) => ({ id, authMethod: 'claude.ai', loggedIn: true, ...extra });
const consoleLogin = (id: string) => ({ id, authMethod: 'console', loggedIn: true });
const base = { on: true, auto: true, keyPaid: true, pick: null, marks: new Map(), now: NOW };

test('a pay-per-use key mode sends an Auto chat to its own subscription login, else the one with the most left', () => {
  const view = { active: 'a', accounts: [sub('a'), sub('b'), sub('c')] };
  assert.equal(autoPlanLogin({ ...base, view }), 'a');
  assert.equal(autoPlanLogin({ ...base, view, pick: 'b' }), 'b');
  const marks = new Map<string, any>([
    ['a', { limitedUntil: NOW + 1 }],
    ['b', { left: 20 }],
    ['c', { left: 70 }],
  ]);
  assert.equal(autoPlanLogin({ ...base, view, marks }), 'c');
  // the marks object main keeps (LoginMarks) is read through its snapshot
  assert.equal(autoPlanLogin({ ...base, view, marks: { snapshot: () => marks } }), 'c');
  // a login with no reading counts as full, whether nothing or only a past lapse is marked on it
  const unread = new Map<string, any>([
    ['a', { limitedUntil: NOW + 1 }],
    ['b', { left: 20 }],
    ['c', { expired: false }],
  ]);
  assert.equal(autoPlanLogin({ ...base, view, marks: unread }), 'c');
  assert.equal(autoPlanLogin({ ...base, view, marks: new Map([['a', { limitedUntil: NOW + 1 }]]) }), 'b');
  // an id shown under another (the same account signed in twice) is found under the one shown
  assert.equal(autoPlanLogin({ ...base, view: { ...view, same: { a2: 'a' } }, pick: 'a2' }), 'a');
});

test('nothing moves when it is off, the chat is not in Auto, or no subscription login can take it', () => {
  const view = { active: 'a', accounts: [sub('a')] };
  assert.equal(autoPlanLogin({ ...base, view, on: false }), null);
  assert.equal(autoPlanLogin({ ...base, view, auto: false }), null);
  assert.equal(autoPlanLogin({ ...base, view: { active: 'k', accounts: [consoleLogin('k')] } }), null);
  assert.equal(autoPlanLogin({ ...base, view: { active: 'a', accounts: [sub('a', { loggedIn: false })] } }), null);
  assert.equal(autoPlanLogin({ ...base, view, marks: new Map([['a', { expired: true }]]) }), null);
  assert.equal(autoPlanLogin({ ...base, view, marks: new Map([['a', { limitedUntil: NOW + 1 }]]) }), null);
  // no logins listed, no view and no marks: nothing is known to take it
  assert.equal(autoPlanLogin({ ...base, view: { active: 'default', accounts: [] } }), null);
  assert.equal(autoPlanLogin({ ...base, view: null, marks: undefined }), null);
});

test('under the subscription setting only a Console login is paid per use: a subscription pick already runs on its plan', () => {
  const view = { active: 'k', accounts: [consoleLogin('k'), sub('a')] };
  const plan = { ...base, keyPaid: false };
  assert.equal(autoPlanLogin({ ...plan, view }), 'a');
  assert.equal(autoPlanLogin({ ...plan, view, pick: 'a' }), null);
  // an unknown pick, or no active login, is not known to be paid per use
  assert.equal(autoPlanLogin({ ...plan, view, pick: 'gone' }), null);
  assert.equal(autoPlanLogin({ ...plan, view: { accounts: [sub('a')] } }), null);
});

function adapterWith(o: {
  accounts: any[];
  keyPaid?: boolean;
  routed?: boolean;
  prefs?: any;
  config?: Record<string, any>;
  own?: Record<string, string>;
}) {
  const events: any[] = [];
  const sent: any[] = [];
  const adapter = new ClaudeAdapter({
    api: {
      isLive: () => false,
      control: async () => {},
      sessionCwd: async () => '/work',
      accounts: () => ({ active: 'k', autoSwitch: true, accounts: o.accounts }),
      metered: () => false,
      keyMode: () => !!o.keyPaid || !!o.routed,
      autoPlanPaid: () => !!o.keyPaid,
    },
    state: new SessionStore(),
    prefs: () => ({ permission: 'default', ...o.prefs }),
    send: async (_chatId: string, _key: string, opts: any) => (sent.push(opts), { elsewhere: [] }),
    enqueue: () => {},
    chatOf: (k: string) => k,
    ref: (c: string) => ({ kind: 'claude', id: c, key: c }),
    emit: (e: any) => (events.push(e), false),
    savedSettings: (chatId: string) => o.config?.[chatId] ?? null,
    moved: () => {},
    served: () => {},
    setGoal: () => {},
    notifyGoal: () => {},
    now: () => NOW,
  });
  for (const [chat, account] of Object.entries(o.own ?? {})) adapter.setOwn(chat, { account });
  return { adapter, events, sent };
}

test('the adapter runs an Auto chat on the subscription login and asks its session for the plan', async () => {
  const t = adapterWith({ accounts: [consoleLogin('k'), sub('a')], keyPaid: true, config: { 'claude:x': { autoRoute: 'global' } } });
  assert.equal(t.adapter.accountOf('claude:x'), 'a');
  assert.equal(t.adapter.settings('claude:x', {}).plan, true);
  await t.adapter.startTurn('claude:x', { kind: 'claude', id: 'claude:x', key: 'claude:x' }, { text: 'hi' });
  assert.deepEqual([t.sent[0]?.account, t.sent[0]?.plan], ['a', true]);
  // a chat by hand keeps the login it runs on, and its billing
  assert.equal(t.adapter.accountOf('claude:y'), 'k');
  assert.equal(t.adapter.settings('claude:y', {}).plan, false);
  // the preference turned off in Settings: Auto keeps the billing Claude Code is set to
  const off = adapterWith({
    accounts: [consoleLogin('k'), sub('a')],
    keyPaid: true,
    prefs: { autoPreferSubscription: false },
    config: { 'claude:x': { autoRoute: 'harness' } },
  });
  assert.equal(off.adapter.accountOf('claude:x'), 'k');
  // Auto turned off is saved as null: the chat's latest Auto turn no longer counts
  const ended = adapterWith({ accounts: [consoleLogin('k'), sub('a')], keyPaid: true, config: { 'claude:x': { autoRoute: null } } });
  noteAutoTurn(ended.adapter, 'claude:x', { autoMode: 'global' });
  assert.equal(ended.adapter.accountOf('claude:x'), 'k');
});

test('the harness says which key settings pay per use; the user’s own provider and the subscription do not', () => {
  const auth = (mode: string, cloud = false) => ({ authMode: () => mode, cloudRoute: () => cloud, readBase: () => null });
  const paid = (mode: string, cloud = false) => turnBilling(auth(mode, cloud), { accts: null }).autoPlanPaid();
  assert.deepEqual(
    ['apiKey', 'mopilot', 'routed', 'subscription'].map((m) => paid(m)),
    [true, true, false, false],
  );
  assert.equal(paid('subscription', true), true, 'a cloud account the shell routes to');
});

test("a new chat's first Auto message counts before its saved mode arrives, and a later message by hand does not", async () => {
  const t = adapterWith({ accounts: [consoleLogin('k'), sub('a')], keyPaid: true });
  const ref = { kind: 'claude', id: 'claude:n', key: 'claude:n' };
  await t.adapter.startTurn('claude:n', ref, { text: 'hi', opts: { autoMode: 'global' } });
  assert.equal(t.events.find((e) => e.kind === 'turnStarting')?.account, 'a');
  assert.equal(claudeInAuto(t.adapter, 'claude:n'), true);
  await t.adapter.startTurn('claude:n', ref, { text: 'again' });
  assert.equal(claudeInAuto(t.adapter, 'claude:n'), false);
  // a chat no turn has started on is not in Auto
  assert.equal(claudeInAuto(adapterWith({ accounts: [] }).adapter, 'claude:z'), false);
  assert.equal(t.events.filter((e) => e.kind === 'turnStarting').at(-1)?.account, 'k');
});

test('the user’s own provider is never left, even with a Console login in use and a claude.ai one signed in', () => {
  const t = adapterWith({ accounts: [consoleLogin('k'), sub('a')], routed: true, config: { 'claude:x': { autoRoute: 'global' } } });
  assert.equal(t.adapter.accountOf('claude:x'), 'k');
  assert.equal(t.adapter.settings('claude:x', {}).plan, false);
});

test('a subscription login that runs out under a key moves the Auto chat to another subscription login', () => {
  const t = adapterWith({
    accounts: [consoleLogin('k'), sub('a'), sub('b')],
    keyPaid: true,
    config: { 'claude:x': { autoRoute: 'harness' } },
  });
  assert.equal(t.adapter.accountOf('claude:x'), 'a');
  const limit = { type: 'rate_limit_event', rate_limit_info: { status: 'rejected' } };
  // an event with no message says nothing
  t.adapter.observe({ key: 'claude:x', kind: 'message', login: true, plan: true, account: 'a' });
  t.adapter.observe({ key: 'claude:x', kind: 'message', msg: limit, login: true, plan: true, account: 'a' });
  assert.deepEqual(
    t.events.filter((e) => e.kind === 'accountSwitched').map((e) => [e.from, e.to]),
    [['a', 'b']],
  );
  assert.equal(t.adapter.accountOf('claude:x'), 'b');
  // a session on the key that runs out has no login to move to
  const key = adapterWith({ accounts: [consoleLogin('k'), sub('a'), sub('b')], keyPaid: true });
  key.adapter.onMessage('claude:y', 'claude:y', limit, { login: false, account: 'k' });
  assert.equal(key.events.filter((e) => e.kind === 'accountSwitched').length, 0);
});

test('preflight leaves an Auto chat on its subscription login rather than moving it within the Console lane', () => {
  const t = adapterWith({
    accounts: [consoleLogin('k'), consoleLogin('k2'), sub('a')],
    keyPaid: false,
    config: { 'claude:x': { autoRoute: 'harness' } },
    own: { 'claude:x': 'k' },
  });
  t.adapter.marks.limited({ login: true }, 'k', NOW, 1_000);
  claudePreflight(t.adapter, 'claude:x', 'claude:x');
  assert.equal(t.adapter.pickOf('claude:x'), 'k');
  assert.equal(t.adapter.accountOf('claude:x'), 'a');
  assert.equal(t.events.filter((e) => e.kind === 'accountSwitched').length, 0);
});
