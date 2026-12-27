// Global Auto uses subscriptions before pay per use: it scores only the best-billed harnesses that can take the turn, moves
// at once off a harness billed worse or unable to take it, and reads billing from the orchestrator as harness "auto" does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { orchestration } from './support/orchestration-harness.ts';

const require = createRequire(import.meta.url);
const { createAutoRoute } = require('../electron/autoRoute/service.cjs');
const { byBilling, decideHarness } = require('../electron/autoRoute/globalPolicy.cjs');
const { installAutoRoute } = require('../electron/app/autoRouteWiring.cjs');
const { chooseHarness } = require('../electron/session/orchestration/autoHarness.cjs');

/** A Global Auto chat on `current`, its harnesses billed as `billing`, scored by `score` (by default each candidate 0.5). */
function globalWorld(o: any) {
  let kind = o.current;
  const record: any = { meta: { config: { autoRoute: 'global', ...(o.state ? { autoRouteState: o.state } : {}) } } };
  const states: any = { chat: {} };
  const switched: string[] = [];
  const scored: string[][] = [];
  const service = createAutoRoute({
    controller: {
      state: { get: (id: string) => states[id], patch: (id: string, p: any) => (states[id] = { ...states[id], ...p }) },
      ref: () => ({ kind }),
    },
    chats: { records: new Map([['chat', record]]), patchMeta: (_id: string, p: any) => (Object.assign(record.meta, p), true) },
    settings: {
      catalogOf: async () => [{ id: 'm', efforts: [] }],
      routeHarness: async (_id: string, w: any) => {
        switched.push(w.harness);
        kind = w.harness;
      },
    },
    router: async () => null,
    scorer: {
      score: (_t: string, c: any[]) => (
        scored.push(c.map((x) => x.kind)), o.score ? o.score(c) : c.map((x) => ({ kind: x.kind, score: 0.5 }))
      ),
    },
    harnesses: {
      kinds: () => o.kinds ?? ['codex', 'claude', 'acp:kimi'],
      fit: o.fit ?? (async () => true),
      ...(o.billing ? { billing: (k: string) => o.billing[k] } : {}),
      paid: () => !!o.paid,
    },
    prefs: () => ({}),
    changed: () => {},
    globalTimeoutMs: 30,
  });
  const start = () => service.beforeStart({ chatId: 'chat', item: { id: 'm', text: 'Fix the failing test', attachments: [], opts: {} } });
  /** The send settled the move Global Auto recorded: the chat has moved. */
  const settled = (harness: string) => service.switchSettled({ chatId: 'chat', ps: { harness }, dropped: false });
  return { start, switched, scored, states, record, settled };
}

test('a chat on pay per use moves at once to a subscription, past a lead it would wait on and a cooldown', async () => {
  const w = globalWorld({
    current: 'codex',
    // the chat moved a turn ago: an ordinary lead would wait out the cooldown
    state: { turns: 2, switchedAt: 1 },
    billing: { codex: 'payPerUse', claude: 'subscription', 'acp:kimi': 'unknown' },
  });
  await w.start();
  assert.deepEqual(w.scored, [['claude']]);
  assert.deepEqual(w.switched, ['claude']);
  // the move counts once the send has settled it
  assert.deepEqual(w.record.meta.config.autoRouteState, { turns: 3, switchedAt: 1 });
  w.settled('claude');
  assert.match(w.states.chat.autoRoute.reason, /^codex runs on pay per use, and a subscription goes first; claude takes it\.$/);
  assert.deepEqual(w.record.meta.config.autoRouteState, { turns: 3, switchedAt: 2 });
});

test('a chat on a subscription never moves onto pay per use, however well it scores, whatever the setting', async () => {
  for (const paid of [false, true]) {
    const w = globalWorld({
      current: 'claude',
      paid,
      billing: { codex: 'payPerUse', claude: 'subscription', 'acp:kimi': 'unknown' },
      score: (c: any[]) =>
        [{ kind: 'codex', score: 0.9 }, ...c.map((x) => ({ kind: x.kind, score: 0.1 }))].filter((s) => c.some((x) => x.kind === s.kind)),
    });
    await w.start();
    assert.deepEqual(w.scored, [['claude']]);
    assert.deepEqual(w.switched, []);
    assert.match(w.states.chat.autoRoute.reason, /claude scores best/);
  }
});

test('with no subscription left, pay per use allowed puts an unmeasured unknown login before a key; not allowed, the chat stays', async () => {
  const caps = {
    current: 'codex',
    billing: { codex: 'payPerUse', claude: 'subscription', 'acp:kimi': 'unknown' },
    fit: async (k: string) => k !== 'claude',
    // HM-Router measured none of them
    score: () => [],
  };
  const open = globalWorld({ ...caps, paid: true });
  await open.start();
  assert.deepEqual(open.scored, [['acp:kimi']]);
  assert.deepEqual(open.switched, ['acp:kimi']);
  assert.match(
    open.states.chat.autoRoute.reason,
    /codex runs on pay per use, and a login whose billing MoPilot can’t see goes first; acp:kimi takes it/,
  );
  const plans = globalWorld({ ...caps, paid: false });
  await plans.start();
  assert.deepEqual(plans.scored, [['codex']]);
  assert.deepEqual(plans.switched, []);
});

test('a chat’s own harness that can’t take the turn is left at once; with nowhere to go it stays and says why', async () => {
  const out = globalWorld({
    current: 'claude',
    state: { turns: 5, switchedAt: 4 },
    billing: { codex: 'subscription', claude: 'subscription', 'acp:kimi': 'unknown' },
    fit: async (k: string) => k === 'codex',
  });
  await out.start();
  assert.deepEqual(out.switched, ['codex']);
  assert.match(
    out.states.chat.autoRoute.reason,
    /^claude can’t take this turn now \(not available, signed out, or out of usage or credits\); codex takes it\.$/,
  );
  const stuck = globalWorld({ current: 'claude', billing: { claude: 'subscription' }, fit: async () => false });
  await stuck.start();
  assert.deepEqual(stuck.switched, []);
  assert.match(stuck.states.chat.autoRoute.reason, /^claude can’t take this turn now .*, but no other harness can take it\.$/);
  // Codex on credits could take it, but "subscriptions only" leaves it out: the reason names the setting
  const barred = globalWorld({
    current: 'claude',
    billing: { codex: 'payPerUse', claude: 'subscription', 'acp:kimi': 'unknown' },
    fit: async (k: string) => k !== 'claude',
  });
  await barred.start();
  assert.deepEqual(barred.switched, []);
  assert.match(
    barred.states.chat.autoRoute.reason,
    /, but only harnesses billed per use could take it, and automatic switching may use only subscriptions \(Settings → General\)\.$/,
  );
});

test('a fit check of the chat’s own harness that doesn’t answer in time keeps it; billing not offered ranks everyone alike', async () => {
  const slow = globalWorld({
    current: 'claude',
    kinds: ['codex'],
    fit: (k: string) => (k === 'claude' ? new Promise(() => {}) : Promise.resolve(false)),
    billing: { claude: 'subscription' },
  });
  await slow.start();
  assert.deepEqual(slow.scored, [['claude']]);
  assert.deepEqual(slow.switched, []);
  // a harnesses reader with no billing (as before): every harness is in the same tier, so nothing is left out
  const plain = globalWorld({
    current: 'codex',
    paid: true,
    score: (c: any[]) => [{ kind: 'claude', score: 0.9 }].filter(() => c.length === 3),
  });
  await plain.start();
  assert.deepEqual(plain.scored, [['codex', 'claude', 'acp:kimi']]);
  assert.deepEqual(plain.switched, ['claude']);
});

test('byBilling names a billing it doesn’t know, and with nothing fit leaves nothing to score', () => {
  const odd = byBilling(
    [
      { kind: 'codex', billing: 'barter' },
      { kind: 'claude', billing: 'subscription' },
    ],
    'codex',
    false,
  );
  assert.deepEqual(odd.candidates, [{ kind: 'claude', billing: 'subscription' }]);
  assert.equal(odd.leave, 'codex runs on billing not known, and a subscription goes first');
  assert.deepEqual(byBilling([], 'codex', true), {
    candidates: [],
    leave: 'codex can’t take this turn now (not available, signed out, or out of usage or credits)',
    nowhere: 'no other harness can take it',
  });
  // a lead is no matter once the chat must leave
  assert.deepEqual(
    decideHarness({
      turns: 3,
      current: 'codex',
      scores: [{ kind: 'claude', score: 0 }],
      lead: { kind: 'claude', count: 1 },
      lastSwitch: 2,
      leave: 'x',
    }),
    { target: 'claude', lead: null, reason: 'x; claude takes it.' },
  );
});

test('the wiring reads billing from the orchestrator’s quota: MoPilot credits are pay per use, a plan a subscription', async () => {
  const records = new Map<string, any>([['a', { meta: { config: { autoRoute: 'global' } } }]]);
  const states: any = { a: {} };
  const live: any = {
    controller: {
      state: { get: (id: string) => states[id] ?? {}, patch: (id: string, p: any) => (states[id] = { ...states[id], ...p }) },
      ref: () => ({ kind: 'codex', id: 'n', key: 'k' }),
    },
    chats: { records, patchMeta: (id: string, p: any) => (Object.assign(records.get(id).meta, p), true) },
    codex: { modelList: async () => ({ data: [{ model: 'gpt-5.5', supportedReasoningEfforts: [] }] }) },
  };
  const quota = (k: string) =>
    k === 'codex'
      ? { limited: false, payPerUse: 'credits', fraction: null, units: null }
      : { limited: false, payPerUse: null, fraction: 0.5, units: 0.5 };
  const orchestrator = { o: { usable: async () => true, kinds: () => ['codex', 'claude'], quota } };
  for (const billing of [undefined, 'subscriptionThenPaid']) {
    states.a = {};
    installAutoRoute(live, {
      orchestrator,
      prefs: () => (billing ? { autoSwitchBilling: billing } : {}),
      changed: () => {},
      router: async () => null,
      table: { benchmarks: [], idf: {}, centroids: {}, results: {} },
    });
    await live.controller.beforeStart({ chatId: 'a', item: { text: 'Fix the failing pytest', opts: {} } });
    await live.controller.onSwitchSettled({ chatId: 'a', ps: { harness: 'claude' }, dropped: false });
    assert.equal(states.a.autoRoute.harness, 'claude');
    assert.match(states.a.autoRoute.reason, /^codex runs on pay per use, and a subscription goes first; claude takes it\.$/);
  }
});

test('harness "auto" for a new bot: the default harness stands for the parent, and a subscription goes before its credits', async () => {
  const h = orchestration({ usable: async () => true, prefs: () => ({}) });
  h.orch.o.kinds = () => ['codex', 'claude'];
  h.orch.o.lacks = () => false;
  const caps: Record<string, any> = {
    codex: { limited: false, payPerUse: 'credits', fraction: null, units: null },
    claude: { limited: false, payPerUse: null, fraction: 0.4, units: 0.4 },
  };
  h.orch.o.quota = (k: string) => caps[k];
  const r = await chooseHarness(h.orch, null, { own: 'codex' });
  assert.equal(r.harness, 'claude');
  assert.match(r.reason, /this chat's harness, codex: can do it, but runs on MoPilot credits/);
  // the default harness on a plan with usage left stays first
  caps.codex = { limited: false, payPerUse: null, fraction: 0.9, units: 0.9 };
  assert.equal((await chooseHarness(h.orch, null, { own: 'codex' })).harness, 'codex');
});
