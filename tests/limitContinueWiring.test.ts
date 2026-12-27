// electron/app/limitContinue.cjs: the limit continuation's composition over main's services: the prefs, the harnesses
// that can run now, the registry's quota and the controller's send.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { attachLimitContinue } = require('../electron/app/limitContinue.cjs');
const { quotaOf } = require('../electron/session/orchestration/autoHarness.cjs');

/** A destination's subscription with usage left (shared/remainingCapacity.mjs's shape). */
const PLAN = { limited: false, payPerUse: null, fraction: 0.5, units: 0.5 };

function wire(
  o: {
    prefs?: any;
    kind?: string;
    destination?: string;
    kinds?: string[];
    instances?: any[] | null;
    quotas?: Record<string, any>;
    usable?: string[];
    configs?: Record<string, any>;
  } = {},
) {
  const calls: any[] = [];
  const asked: any[] = [];
  const state = { turn: 'idle', activeTurn: null, queue: [], pendingSwitch: null };
  const controller: any = {
    send: async (...a: any[]) => (calls.push(a), { action: 'started' }),
    ref: () => ({ kind: o.kind ?? 'codex' }),
    state: { get: () => state, patch: (_id: string, patch: object) => Object.assign(state, patch) },
  };
  const patched: any[] = [];
  const live = {
    controller,
    chats: {
      record: () => ({ meta: {} }),
      records: new Map(Object.entries(o.configs ?? {}).map(([id, config]) => [id, { meta: { config } }])),
      patchMeta: (...a: any[]) => (patched.push(a), true),
      get: (id: string) => ({ id }),
    },
    identity: { instances: (family: string) => (asked.push(family), o.instances ?? null) },
  };
  const broadcast: any[] = [];
  const orchestrator = {
    o: {
      kinds: () => o.kinds ?? ['codex', 'claude', 'acp:kimi'],
      usable: async (k: string) => (o.usable ?? [o.destination ?? 'claude']).includes(k),
      lacks: () => false,
      quota: (k: string) => (k === (o.kind ?? 'codex') ? quotaOf(o.instances, k) : Object.hasOwn(o.quotas ?? {}, k) ? o.quotas?.[k] : PLAN),
      controller,
    },
  };
  const limit = attachLimitContinue({ live, orchestrator, prefs: () => o.prefs, broadcastAll: (...a: any[]) => broadcast.push(a) });
  return { limit, calls, broadcast, patched, asked, controller };
}

test('reset continuation defaults on and harness switching requires its own explicit opt-in', () => {
  for (const [prefs, resume, switchHarness] of [
    [undefined, true, false],
    [null, true, false],
    [{}, true, false],
    [{ autoContinueOnLimit: true }, true, false],
    [{ autoContinueOnLimit: false }, false, false],
    [{ autoContinueOnLimit: false, autoSwitchHarnessOnLimit: true }, false, true],
    [{ autoContinueOnLimit: true, autoSwitchHarnessOnLimit: true }, true, true],
    [{ autoSwitchHarnessOnLimit: false }, true, false],
    [{ autoSwitchHarnessOnLimit: null }, true, false],
    [{ autoSwitchHarnessOnLimit: 'true' }, true, false],
  ] as const) {
    const { limit } = wire({ prefs });
    assert.equal(limit.resumeEnabled(), resume);
    assert.equal(limit.switchEnabled(), switchHarness);
  }
});

test('automatic switching waits until every source account is exhausted, while ACP uses its single-account limit event', async () => {
  const plan = (account: string, limited: boolean) => ({ account, status: 'ok', billing: 'subscription', limited });
  for (const kind of ['codex', 'claude', 'acp:kimi']) {
    for (const [instances, pooledExhausted] of [
      [null, false],
      [[], false],
      [[plan('a', true), plan('b', false)], false],
      [[plan('a', true), plan('b', true)], true],
      [[plan('a', true), { account: 'key', status: 'ok', billing: 'apiKey', active: true }], false],
    ] as const) {
      const t = wire({
        kind,
        destination: kind === 'claude' ? 'codex' : 'claude',
        prefs: { autoContinueOnLimit: false, autoSwitchHarnessOnLimit: true },
        instances: instances as any,
      });
      const owner = { chatId: 'chat', kind, afterSwitch: false };
      t.limit.owners.set('chat', owner);
      await t.limit.settle(owner);
      assert.equal(t.calls.length, Number(kind === 'acp:kimi' || pooledExhausted), `${kind}: ${JSON.stringify(instances)}`);
    }
  }
});

test('a Global Auto chat switches harness at its limit with the preference off; other chats follow the preference', async () => {
  const exhausted = [
    { account: 'a', status: 'ok', billing: 'subscription', limited: true },
    { account: 'b', status: 'ok', billing: 'subscription', limited: true },
  ];
  const configs = { global: { autoRoute: 'global' }, harness: { autoRoute: 'harness' }, plain: {}, off: { autoRoute: null } };
  for (const [chatId, switched] of [
    ['global', true],
    ['harness', false],
    ['plain', false],
    ['off', false],
    ['unknown', false],
  ] as const) {
    const t = wire({ prefs: { autoContinueOnLimit: false }, instances: exhausted, configs });
    assert.equal(t.limit.switchEnabled(chatId), switched, chatId);
    const owner = { chatId, kind: 'codex', afterSwitch: false };
    t.limit.owners.set(chatId, owner);
    await t.limit.settle(owner);
    assert.equal(t.calls.length, Number(switched), `${chatId}: Continue sent on the other harness`);
    if (switched) assert.equal(t.calls[0][0], chatId);
  }
  // no chat (the generic check) reads only the preference
  assert.equal(wire({ configs }).limit.switchEnabled(''), false);
  assert.equal(wire({ configs, prefs: { autoSwitchHarnessOnLimit: true } }).limit.switchEnabled('harness'), true);
  // Global Auto still needs every account of the harness out, and the billing setting still bounds the destination
  const left = wire({ prefs: { autoContinueOnLimit: false }, instances: [exhausted[0], { ...exhausted[1], limited: false }], configs });
  const owner = { chatId: 'global', kind: 'codex', afterSwitch: false };
  left.limit.owners.set('global', owner);
  await left.limit.settle(owner);
  assert.equal(left.calls.length, 0, 'an account with quota left keeps the chat on its harness');
  const paid = wire({
    prefs: { autoContinueOnLimit: false },
    instances: exhausted,
    configs,
    quotas: { claude: { limited: false, payPerUse: 'apiKey', fraction: null, units: null } },
  });
  assert.equal(await paid.limit.choose('global', 'codex'), null, 'subscriptions only still refuses an API key');
});

test('automatic switching reads the same model preferences as the composer', () => {
  const prefs = { model: 'gpt-6.1-sol', claudeSelection: { model: 'opus' } };
  assert.equal(wire({ prefs }).limit.prefs(), prefs);
});

test('unknown pooled quota never authorizes switching; an ACP limit needs no pooled quota reader', () => {
  assert.equal(wire().limit.exhausted('not-a-harness'), false);
  const limit = attachLimitContinue({
    live: { controller: { state: {} } },
    orchestrator: { o: {} },
    prefs: () => ({ autoSwitchHarnessOnLimit: true }),
    broadcastAll() {},
  });
  assert.equal(limit.exhausted('codex'), false);
  assert.equal(limit.exhausted('acp:kimi'), true);
});

test('the other harness is picked among every admitted one that takes the chat over in place, with its billing', async () => {
  const t = wire();
  assert.deepEqual(await t.limit.choose('chat', 'codex'), { harness: 'claude', billing: 'subscription' });
  assert.equal(await t.limit.choose('chat', 'claude'), null, 'Codex is not usable here');
  // an ACP harness whose plan main reads is a subscription like the first tier
  const acp = wire({ destination: 'acp:kimi' });
  assert.deepEqual(await acp.limit.choose('chat', 'codex'), { harness: 'acp:kimi', billing: 'subscription' });
  // a kind that can't take a chat over in place is never a destination, even when it is listed and usable
  const odd = wire({ kinds: ['codex', 'acp:', 'claude'], usable: ['acp:', 'claude'] });
  assert.deepEqual(await odd.limit.choose('chat', 'codex'), { harness: 'claude', billing: 'subscription' });
});

test('subscriptions only keeps a limit switch off pay per use and unknown billing; allowing them ranks them after plans', async () => {
  const quotas = { claude: { limited: false, payPerUse: 'apiKey', fraction: null, units: null }, 'acp:kimi': null };
  const usable = ['claude', 'acp:kimi'];
  const only = wire({ quotas, usable, prefs: { autoSwitchHarnessOnLimit: true } });
  assert.equal(await only.limit.choose('chat', 'codex'), null, 'an API key and an unknown login are refused by default');
  const paid = wire({ quotas, usable, prefs: { autoSwitchBilling: 'subscriptionThenPaid' } });
  assert.deepEqual(await paid.limit.choose('chat', 'codex'), { harness: 'acp:kimi', billing: 'billing not known' });
  const key = wire({ quotas: { ...quotas, 'acp:kimi': { limited: true } }, usable, prefs: { autoSwitchBilling: 'subscriptionThenPaid' } });
  assert.deepEqual(await key.limit.choose('chat', 'codex'), { harness: 'claude', billing: 'API key, billed per use' });
});

test('a MoMo chat is never switched to another harness at its limit: it waits for its brain’s quota', async () => {
  const t = wire();
  const live = (t.limit as any).controller;
  assert.ok(live);
  const momo = attachLimitContinue({
    live: { controller: live, chats: { records: new Map([['m', { meta: { momo: 'main' } }]]) }, identity: null },
    orchestrator: {
      o: { kinds: () => ['codex', 'claude'], usable: async () => true, lacks: () => false, quota: () => null, controller: live },
    },
    prefs: () => ({}),
    broadcastAll() {},
  });
  assert.equal(await momo.choose('m', 'codex'), null);
});

test('a harness list or chat that cannot be read leaves nothing to switch to, noted rather than thrown', async () => {
  const live = { controller: { send: async () => undefined }, chats: {}, identity: null };
  const wired = (o: any) => attachLimitContinue({ live, orchestrator: { o }, prefs: () => ({}), broadcastAll() {} });
  const listing = wired({
    kinds: () => {
      throw new Error('no kinds');
    },
  });
  assert.equal(await listing.choose('chat', 'codex'), null);
  const unreadable = wired({
    kinds: () => ['codex', 'claude'],
    controller: {
      ref: () => {
        throw new Error('gone');
      },
    },
    usable: async () => true,
  });
  assert.equal(await unreadable.choose('chat', 'codex'), null);
});

test('the reset time is the registry’s, by the family of the harness', () => {
  const instances = [{ account: 'a', status: 'ok', limited: true, billing: 'subscription', limitedUntil: 123 }];
  const t = wire({ instances });
  assert.equal(t.limit.resetAt('codex'), 123);
  assert.deepEqual(t.asked, ['codex']);
  assert.equal(wire().limit.resetAt('codex'), null);
});

test('Continue goes through the controller and waits for its receipt; windows see it as MoPilot’s', async () => {
  const t = wire();
  const receipt = await t.limit.send('chat', { id: 'x' });
  assert.deepEqual(receipt, { action: 'started' });
  assert.deepEqual(t.calls[0], ['chat', { id: 'x' }, null, true]);
  const item = t.limit.make('chat', 'Continue', { by: 'mopilot', title: 'Continuing after the usage limit' });
  assert.equal(item.text, 'Continue');
  assert.deepEqual(t.broadcast, [['chats:changed', { id: 'chat', chat: { id: 'chat' } }]]);
  assert.equal(t.patched.length, 1);
});

test("a limit the harness reports marks the chat limited until the registry's reset for its plan logins", () => {
  const resets = 9_000_000_000_000;
  const plan = { account: 'a', status: 'ok', billing: 'subscription', limited: true, limitedUntil: resets };
  const w = wire({ prefs: { autoContinueOnLimit: false }, instances: [plan] });
  // the chat store's record of the chat: the mark is written beside what the chat already keeps
  w.controller.onLimit('chat', {});
  const [id, patch] = w.patched.at(-1);
  assert.equal(id, 'chat');
  assert.equal(patch.limited.resetsAt, resets);
});
