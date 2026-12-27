// Auto chats on Codex prefer a ChatGPT login to an added API key (or MoPilot credits): which login the main app-server
// holds for them (identity/accounts/autoPlan.cjs), that the active key stays the user's choice through relay routing and
// limit moves, which thread openings run on that login (identity/contract/codexProvider.cjs planThread, harness/codex.cjs
// threadProvider) and main's wiring (app/codexAutoPlan.cjs). Codex and the main app-server are faked
// (tests/support/electron-accounts.ts); data is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setup, sub, flush, codex } from './support/electron-accounts.ts';

const require = createRequire(import.meta.url);
const { planThread, PLAN_PROVIDER, withProvider } = require('../electron/identity/contract/codexProvider.cjs');
const { wireCodexAutoPlan } = require('../electron/app/codexAutoPlan.cjs');
const { CodexAdapter } = require('../electron/harness/codex.cjs');
const { SessionStore } = require('../electron/session/state.cjs');

const key = (id: string, extra: object = {}) => ({ id, kind: 'apiKey', status: 'ok', ...extra });
const mopilot = key('mopilot', { mopilot: true, baseUrl: 'https://gw.example.test/v1' });

/** A pool on added key `k` with two ChatGPT logins, its relay started, and the hook main sets (on, threaded). */
async function pool(
  t: any,
  o: {
    active?: string;
    accounts?: any[];
    on?: boolean;
    threaded?: boolean;
    pool?: string;
    defaultAuth?: any;
    homes?: Record<string, string>;
  } = {},
) {
  const hook = { on: o.on ?? true, threaded: o.threaded ?? true };
  const r = setup(t, {
    state: {
      active: o.active ?? 'k',
      pool: o.pool ?? 'spread',
      autoSwitch: true,
      accounts: o.accounts ?? [key('k'), sub('s1', { limits: { used: 10 } }), sub('s2', { limits: { used: 40 } })],
    },
    // the CLI's own sign-in only where a case asks for it
    defaultAuth: o.defaultAuth ?? 'none',
    homes: o.homes ?? { k: 'key:sk-k', mopilot: 'key:mpk', s1: 's1@example.com', s2: 's2@example.com' },
  });
  await r.a.startRelay();
  r.a.autoPlan = { on: () => hook.on, threaded: () => hook.threaded };
  const logins: string[] = [];
  r.a.mainRequest = async (m: string, p: any) => {
    if (m === 'account/login/start') logins.push(p.type === 'chatgptAuthTokens' ? p.chatgptAccountId : p.type);
    return {};
  };
  return { ...r, hook, logins };
}

test('the main app-server holds the least used ChatGPT login while an added key or MoPilot credits is active', async (t) => {
  const { a } = await pool(t);
  assert.equal(a.planMain()?.id, 's1');
  assert.equal(a.mainAccount()?.id, 's1');
  assert.equal(a.view().planMain, 's1');
  assert.equal(a.view().active, 'k', 'the key stays the account the user chose');
  const credits = await pool(t, { active: 'mopilot', accounts: [mopilot, sub('s1')] });
  assert.equal(credits.a.planMain()?.id, 's1');
  // a login with no usage reading yet sorts as unused, beside measured ones
  const mixed = await pool(t, {
    accounts: [key('k'), sub('s1', { limits: { used: 10 } }), sub('s2', { limits: { used: 40 } }), sub('s3')],
  });
  assert.equal(mixed.a.planMain()?.id, 's3');
});

test('nothing moves without the preference, a provider route, the relay, an added key or a usable ChatGPT login', async (t) => {
  const off = await pool(t, { on: false });
  assert.equal(off.a.planMain(), null);
  assert.equal(off.a.mainAccount()?.id, 'k');
  assert.equal(off.a.view().planMain, null);
  assert.equal((await pool(t, { threaded: false })).a.planMain(), null, 'a key the app-server itself signs in with');
  const noRelay = await pool(t);
  noRelay.a.relay = null;
  assert.equal(noRelay.a.planMain(), null);
  const noHook = await pool(t);
  noHook.a.autoPlan = null;
  assert.equal(noHook.a.planMain(), null);
  const noActive = await pool(t);
  noActive.a.state.active = null;
  assert.equal(noActive.a.planMain(), null);
  assert.equal((await pool(t, { active: 's2' })).a.planMain(), null, 'a ChatGPT login already active');
  const cliKey = await pool(t, { active: 'default', accounts: [key('default'), sub('s1')], defaultAuth: { key: 'sk-cli' } });
  assert.equal(cliKey.a.planMain(), null, "the CLI's own key signs the app-server in itself");
  const none = await pool(t, { accounts: [key('k'), sub('s1', { status: 'expired' })] });
  assert.equal(none.a.planMain(), null);
});

test('signing in follows the plan: a login that runs out moves Auto chats to the next, then back to the key', async (t) => {
  const { a, logins } = await pool(t);
  await a.apply();
  assert.deepEqual(logins, ['acct-s1']);
  assert.equal(a.applied, 's1');
  a.markLimited(a.get('s1'));
  await flush();
  assert.equal(a.applied, 's2');
  assert.deepEqual(logins, ['acct-s1', 'acct-s2']);
  // nothing new to sign in with: no second request for the same plan
  a.replan();
  await flush();
  assert.equal(logins.length, 2);
  a.markLimited(a.get('s2'));
  await flush();
  assert.equal(a.applied, 'k', 'no ChatGPT login left: the key');
  assert.equal(a.state.active, 'k');
  // a reading that lifts the limit brings the plan back
  a.get('s1').limits = { used: 10 };
  await a.refreshUsage([]);
  await flush();
  assert.equal(a.applied, 's1');
});

test('a replan before the app-server first signed in waits for that sign-in; a failed sign-in is noted', async (t) => {
  const { a } = await pool(t);
  a.replan();
  assert.equal(a.replanning, null, 'nothing applied yet: the (re)connect applies the plan');
  await a.apply();
  a.mainRequest = async () => {
    throw new Error('app-server gone');
  };
  a.markLimited(a.get('s1'));
  assert.equal(a.replanning, 's2');
  await flush();
  assert.equal(a.replanning, null);
});

test('a plan that changes while it is signing in is applied again', async (t) => {
  const { a } = await pool(t);
  await a.apply(); // applied s1
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const request = a.mainRequest;
  a.mainRequest = async (m: string, p: any) => {
    await gate;
    return request(m, p);
  };
  a.markLimited(a.get('s1')); // replan to s2, held at its sign-in
  await flush();
  assert.equal(a.replanning, 's2');
  a.get('s1').limits = { used: 10 }; // s1 comes back before s2's sign-in lands
  a.replan(); // want === applied: skipped now, applied again once s2 settles
  release();
  await flush(20);
  assert.equal(a.applied, 's1', 'the plan the pool holds now');
});

test('a sign-in that settles with no active account leaves the plan where it is', async (t) => {
  const { a } = await pool(t);
  await a.apply(); // applied s1
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const request = a.mainRequest;
  a.mainRequest = async (m: string, p: any) => {
    await gate;
    return request(m, p);
  };
  a.markLimited(a.get('s1')); // replan to s2, held at its sign-in
  await flush();
  a.state.active = null; // the last account was signed out while it ran
  release();
  await flush(20);
  assert.equal(a.replanning, null);
});

test('relay routing and limit moves keep the active key: a single pool moves the plan, never the user’s choice', async (t) => {
  const { a } = await pool(t, { pool: 'single' });
  assert.equal(a.pickFor('t1', new Set())?.id, 's1');
  a.markLimited(a.get('s1'));
  await flush();
  assert.equal(a.pickFor('t2', new Set())?.id, 's2');
  await flush();
  assert.equal(a.state.active, 'k');
  // a turn that ran out on the plan moves its chat by pin, not by switching the app
  const lim = await pool(t, { pool: 'single' });
  lim.a.prepareContinue = () => () => undefined;
  await lim.a.onTurnLimit('t3', 's1', 'turn-1');
  assert.equal(lim.a.pins.get('t3')?.id, 's2');
  assert.equal(lim.a.state.active, 'k');
});

test("the app-server's token refresh answers for the login it holds", async (t) => {
  const { a, server } = await pool(t);
  const answered: any[] = [];
  const send = server.send;
  server.send = (m: any) => (m.id === 'r1' ? answered.push(m) : send(m));
  a.onMainMessage({ id: 'r1', method: 'account/chatgptAuthTokens/refresh', params: {} });
  await flush(12);
  assert.equal(answered[0]?.result?.chatgptAccountId, 'acct-s1');
});

test('a login record without a kind still refreshes as a ChatGPT login', async (t) => {
  const { a, server } = await pool(t);
  await a.apply();
  delete a.get('s1').kind; // an account saved before records carried one
  const answered: any[] = [];
  const send = server.send;
  server.send = (m: any) => (m.id === 'r1' ? answered.push(m) : send(m));
  a.onMainMessage({ id: 'r1', method: 'account/chatgptAuthTokens/refresh', params: {} });
  await flush(12);
  assert.equal(answered[0]?.result?.chatgptAccountId, 'acct-s1');
});

test('a plan login that cannot refresh moves the plan without taking the user’s key choice', async (t) => {
  const { a, server } = await pool(t);
  await a.apply();
  assert.equal(a.applied, 's1');
  // s1's sign-in is gone: its sidecar no longer reads an account
  const handle = codex.handle;
  codex.handle = (method: string, params: any, home: string) =>
    method === 'account/read' ? { account: null } : handle(method, params, home);
  try {
    const answered: any[] = [];
    const send = server.send;
    server.send = (m: any) => (m.id === 'r1' ? answered.push(m) : send(m));
    a.onMainMessage({ id: 'r1', method: 'account/chatgptAuthTokens/refresh', params: {} });
    await flush(12);
    assert.equal(answered[0]?.result?.chatgptAccountId, 'acct-s2');
    assert.equal(a.get('s1').status, 'expired');
    assert.equal(a.state.active, 'k', 'the key the user chose stays active');
    assert.equal(a.applied, 's2', 'the app-server holds the next login');
  } finally {
    codex.handle = handle;
  }
});

test('removing the plan login moves Auto chats to the next one, never the key', async (t) => {
  const { a } = await pool(t);
  await a.apply();
  assert.equal(a.applied, 's1');
  await a.remove('s1');
  await flush(12);
  assert.equal(a.state.active, 'k', 'the key the user chose stays active');
  assert.equal(a.applied, 's2', 'the app-server holds the next login');
});

test('turning the plan off keeps the key: a stale login refresh never makes a ChatGPT account active again', async (t) => {
  const { a, server } = await pool(t);
  await a.apply();
  assert.equal(a.applied, 's1');
  // the user turns the preference off; the app-server is signed in with the key (nothing to send for its provider route)
  a.autoPlan = { on: () => false, threaded: () => true };
  a.replan();
  await flush(12);
  assert.equal(a.applied, 'k');
  const answered: any[] = [];
  const send = server.send;
  server.send = (m: any) => (m.id === 'r1' ? answered.push(m) : send(m));
  a.onMainMessage({ id: 'r1', method: 'account/chatgptAuthTokens/refresh', params: {} });
  await flush(12);
  assert.equal(answered[0]?.error?.message, 'Your sign-in expired. Sign in again in Settings → Accounts & billing.');
  assert.equal(a.state.active, 'k', 'the key the user chose stays active');
  assert.equal(a.applied, 'k');
});

test('a key chat at its limit is never charged to the plan login', async (t) => {
  const { a, notices } = await pool(t, { pool: 'single' });
  await a.apply();
  await a.onTurnLimit('key-thread', null, 'turn-1');
  await flush();
  assert.equal(a.get('s1').limits?.reached, undefined, 'the plan is untouched');
  assert.equal(a.get('k').limits?.reached, true, 'the key it ran on is the one marked');
  assert.equal(a.state.active, 'k');
  assert.ok(!notices().some((n: any) => n.kind === 'resume'), 'no move to a plan');
});

test('a key switch stands when only the plan’s sign-in fails', async (t) => {
  const { a } = await pool(t, {
    accounts: [key('k'), key('k2'), sub('s1')],
    homes: { k: 'key:sk-k', k2: 'key:sk-k2', s1: 's1@example.com' },
  });
  a.mainRequest = async () => {
    throw new Error('app-server gone');
  };
  const view = await a.switchTo('k2');
  assert.equal(view.active, 'k2', 'the account the user picked');
  assert.equal(a.state.active, 'k2');
});

test('a plan pin is dropped when its chat opens on the key, but a user’s account choice stays', async (t) => {
  const { a } = await pool(t);
  a.pins.set('t1', { id: 's1', at: Date.now() });
  a.pins.set('t2', { id: 's1', at: Date.now(), sticky: true });
  a.pins.set('t3', { id: 's1', at: Date.now() });
  a.state.chatPins = { t3: 's1' };
  a.forgetPlanPin('t1');
  a.forgetPlanPin('t2');
  a.forgetPlanPin('t3');
  a.forgetPlanPin(42);
  assert.equal(a.pins.has('t1'), false);
  assert.equal(a.pins.get('t2')?.id, 's1', 'the user put this chat on an account');
  assert.equal(a.pins.get('t3')?.id, 's1', 'and this one stays chosen too');
});

test('a thread start in Auto never sends the renderer marker to Codex', () => {
  const { outgoingRequest } = require('../electron/harness/codexOutgoing.cjs');
  const adapter = {
    server: { threadConfig: null },
    threadProvider: () => PLAN_PROVIDER,
    keptProviders: () => ({}),
    userTrust: {},
    tools: null,
  };
  const out = outgoingRequest(adapter, { id: 1, method: 'thread/start', params: { cwd: '/w', autoChat: true } }, false, () => {});
  assert.equal('autoChat' in out.params, false);
  assert.equal(out.params.modelProvider, 'openai');
  // a request without params still gets the provider and no marker
  const bare = outgoingRequest(adapter, { id: 2, method: 'thread/start', params: null }, false, () => {});
  assert.equal(bare.params.modelProvider, 'openai');
});

test("only a moved chat's fork is trusted in its folder, as a new thread is; the mark never goes to Codex", async () => {
  const { outgoingRequest } = require('../electron/harness/codexOutgoing.cjs');
  const adapter = { server: { threadConfig: null }, threadProvider: () => null, keptProviders: () => ({}), userTrust: {}, tools: null };
  const fork = (params: object) => outgoingRequest(adapter, { id: 1, method: 'thread/fork', params }, false, () => {}).params;
  const moved = fork({ threadId: 't', cwd: '/w', trustFolder: true });
  assert.deepEqual(moved.config.projects, { '/w': { trust_level: 'trusted' } });
  assert.equal('trustFolder' in moved, false);
  assert.equal(fork({ threadId: 't' }).config?.projects, undefined);
  // a linked session that continues a copy of a chat names its folder too, which nobody trusted
  const { ChatStarter } = require('../electron/platform/chatStart.cjs');
  const sent: any[] = [];
  const starter = new ChatStarter({
    prefs: () => ({}),
    chats: { patchMeta: () => true },
    started() {},
    codexFork: async (p: object) => (sent.push(fork(p)), { id: 'child' }),
  });
  for (const permission of ['read-only', 'default']) await starter.forkCodex('parent', '/w', null, { permission });
  assert.deepEqual(
    sent.map((p) => p.config?.projects),
    [undefined, undefined],
  );
});

test('pickFor with nothing healthy keeps a ChatGPT login, and never a key', async (t) => {
  const { a } = await pool(t, { pool: 'single' });
  // the app is on a ChatGPT login, and every login is out of usage
  a.state.active = 's1';
  a.markLimited(a.get('s1'));
  a.markLimited(a.get('s2'));
  assert.equal(a.pickFor('t1', new Set())?.id, 's1', 'the login the app is on, as before');
  // one saved before records carried a kind is still a ChatGPT login, never a key
  delete a.get('s1').kind;
  assert.equal(a.pickFor('t1', new Set())?.id, 's1');
  assert.equal(a.pickFor('t1', new Set(['s1'])), undefined, 'nothing left to try');
  // no active account at all: pass the request through
  a.state.active = null;
  assert.equal(a.pickFor('t2', new Set()), null);
});

test('all logins out: a ChatGPT request is never signed as the active key', async (t) => {
  const { a } = await pool(t, { pool: 'single' });
  a.markLimited(a.get('s1'));
  a.markLimited(a.get('s2'));
  assert.equal(a.planMain(), null);
  // pass the request through with its own login: the key cannot serve a ChatGPT lane
  assert.equal(a.pickFor('t1', new Set()), null);
  await assert.rejects(a.tokens(a.get('k')), /The login changed/);
  assert.equal(a.get('k').status, 'ok', "the key's sign-in is not read or expired");
});

test('thread openings: a helper never, a new thread only when its window opened it in Auto, a resumed one by its chat, all only while planned', () => {
  const base = {
    planned: true,
    params: { threadId: 't', autoChat: true },
    helper: false,
    chatAuto: (id: string) => id === 't',
  };
  assert.equal(planThread({ ...base, method: 'thread/start' }), true);
  // a background start (a scheduled run, Molly, MoMo) carries no marker: it keeps the key
  assert.equal(planThread({ ...base, method: 'thread/start', params: { autoChat: undefined } }), false);
  assert.equal(planThread({ ...base, method: 'thread/start', params: {} }), false);
  assert.equal(planThread({ ...base, method: 'thread/resume' }), true);
  assert.equal(planThread({ ...base, method: 'thread/fork', params: { threadId: 'other' } }), false);
  assert.equal(planThread({ ...base, method: 'thread/resume', params: {} }), false);
  assert.equal(planThread({ ...base, method: 'thread/resume', params: null }), false);
  assert.equal(planThread({ ...base, method: 'thread/start', helper: true }), false);
  assert.equal(planThread({ ...base, method: 'thread/start', planned: false }), false);
  // the built-in provider is named, so a thread that last ran on a key runs on the login now
  const kept = { sage_k: { name: 'OpenAI' } };
  const p = withProvider({ threadId: 't' }, PLAN_PROVIDER, kept);
  assert.equal(p.modelProvider, 'openai');
  assert.deepEqual(p.config.model_providers, kept);
});

test('a Codex thread opening asks the providers whether it runs on the plan', () => {
  const { ISOLATED_THREAD } = require('../electron/harness/codexIsolation.cjs');
  const key = { modelProvider: 'sage_k', config: { model_providers: {} } };
  let planned = false;
  const made = (providers: any) =>
    new CodexAdapter({ server: { listeners: new Set(), intercepts: new Set(), send() {} }, state: new SessionStore(), providers });
  const adapter = made({ current: () => key, pending: () => null, planThread: () => planned });
  assert.equal(adapter.threadProvider('thread/start', { autoChat: true }, false), key);
  planned = true;
  assert.equal(adapter.threadProvider('thread/start', { autoChat: true }, false), PLAN_PROVIDER);
  // a chat kept apart from the coding side (MoMo's) never runs on the plan, even marked Auto
  assert.equal(adapter.threadProvider('thread/start', { autoChat: true, [ISOLATED_THREAD]: true }, false), key);
  assert.equal(made({ current: () => key, pending: () => null }).threadProvider('thread/start', { autoChat: true }, false), key);
});

test('a chat switched to Codex starts its thread on the plan only when the chat is in Auto, never a MoMo chat', async () => {
  const { switchAdapter } = require('../electron/session/switchAdapters.cjs');
  const start = async (config: any, isolated = false) => {
    const started: any[] = [];
    let claimed: string | null = null;
    const r: any = {
      prefs: () => ({ permission: 'default', serviceTier: null }),
      isolated: () => isolated,
      permissionParams: () => ({}),
      chats: { record: () => ({ meta: { config } }) },
      codex: {
        startThread: async (p: any, o: any) => (started.push(p), o.onThread?.('t'), { thread: { id: 't' } }),
      },
    };
    await switchAdapter('codex').start(r, '/w', 'gpt', (id: string) => (claimed = id), 'c1');
    assert.equal(claimed, 't');
    return started[0];
  };
  assert.equal((await start({ autoRoute: 'harness' })).autoChat, true);
  assert.equal('autoChat' in (await start({ autoRoute: null })), false);
  assert.equal('autoChat' in (await start({ autoRoute: 'harness' }, true)), false, 'a kept-apart chat never runs on the plan');
});

test('main wires the preference, the login actually held, chats’ Auto modes, the plan pin and the replan', () => {
  const prefs: any = { autoRouteNewChats: 'global' };
  const accounts: any = {
    planMain: () => ({ id: 's1' }),
    applied: 's1',
    active: () => ({ id: 'k', kind: 'apiKey' }),
    replan: () => (accounts.replans = (accounts.replans ?? 0) + 1),
    forgetPlanPin: (id: string) => accounts.forgot.push(id),
    forgot: [],
  };
  const providers: any = { current: () => ({ modelProvider: 'sage_k' }) };
  const configs: Record<string, any> = { c1: { autoRoute: 'harness' }, c2: { autoRoute: null } };
  const live: any = {
    chats: { records: new Map(Object.entries(configs).map(([id, config]) => [id, { meta: { config } }])) },
    controller: { chatOf: (threadId: string) => ({ t1: 'c1', t2: 'c2' })[threadId] },
  };
  wireCodexAutoPlan({ accounts, providers, readState: () => ({ prefs }), live });
  assert.equal(accounts.autoPlan.on(), true);
  assert.equal(accounts.autoPlan.threaded(), true);
  prefs.autoPreferSubscription = false;
  assert.equal(accounts.autoPlan.on(), false);
  providers.current = () => null;
  assert.equal(accounts.autoPlan.threaded(), false);
  // only a start its window opened in Auto runs on the plan; the app-server must hold it already
  assert.equal(providers.planThread('thread/start', { autoChat: true }, false), true);
  assert.equal(providers.planThread('thread/start', {}, false), false, 'a background start keeps the key');
  accounts.applied = 'k';
  assert.equal(providers.planThread('thread/start', { autoChat: true }, false), false, 'not signed in as the plan yet');
  accounts.applied = 's1';
  assert.equal(providers.planThread('thread/resume', { threadId: 't1' }, false), true);
  assert.equal(providers.planThread('thread/resume', { threadId: 't2' }, false), false);
  assert.equal(providers.planThread('thread/resume', { threadId: 'gone' }, false), false);
  // a resumed chat opening on the key drops a plan pin, but never a fork's parent
  assert.deepEqual(accounts.forgot, ['t2', 'gone']);
  providers.planThread('thread/fork', { threadId: 't1' }, false);
  assert.deepEqual(accounts.forgot, ['t2', 'gone'], 'a fork names its parent, not itself');
  live.codexReplan();
  assert.equal(accounts.replans, 1);
  // before main's services are up, no chat reads as in Auto (a start's own marker still decides)
  const early: any = {};
  wireCodexAutoPlan({ accounts, providers, readState: () => undefined, live: early });
  assert.equal(providers.planThread('thread/resume', { threadId: 't1' }, false), false);
  assert.equal(providers.planThread('thread/start', { autoChat: true }, false), true);
  assert.equal(accounts.autoPlan.on(), true);
});
