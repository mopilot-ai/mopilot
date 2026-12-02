// electron/session/orchestration/autoHarness.cjs by billing: subscriptions first, then a login whose billing is not
// known, then pay per use; "subscriptions only" (the default) refuses the last two for any harness but the parent's own.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { orchestration } from './support/orchestration-harness.ts';
import { SESSION_BACKGROUND as BACKGROUND } from './support/orchestration-harness.ts';

const require = createRequire(import.meta.url);
const { chooseHarness, billingWords } = require('../electron/session/orchestration/autoHarness.cjs');
const acpQuirks = require('../electron/harness/quirks/index.cjs');

const REFS: Record<string, any> = {
  codex: { kind: 'codex', id: 'x', key: 'x' },
  claude: { kind: 'claude', id: 'c', key: 'claude:c' },
  'acp:kimi': { kind: 'acp:kimi', id: 'k', key: 'acp:kimi:k' },
};
const plan = (fraction = 0.5) => ({ limited: false, payPerUse: null, fraction, units: fraction });
const key = (payPerUse = 'apiKey') => ({ limited: false, payPerUse, fraction: null, units: null });
const OUT = { limited: true, payPerUse: null, fraction: 0, units: 0 };
const UNKNOWN = { limited: false, payPerUse: null, fraction: null, units: null };

/** A parent on `own` whose harnesses have these quotas (null: none known), under this billing choice. */
function routed(own: string, caps: Record<string, any>, billing?: string) {
  const h = orchestration({
    usable: async () => true,
    prefs: () => ({ maxParallelChildren: 3, ...(billing ? { autoSwitchBilling: billing } : {}) }),
  });
  h.refs.set('top', REFS[own]);
  h.orch.o.kinds = () => ['codex', 'claude', 'acp:kimi'];
  h.orch.o.lacks = () => false;
  h.orch.o.quota = (kind: string) => caps[kind] ?? null;
  return h;
}

test('subscriptions only, the default: pay per use and an unknown login are refused, each with why', async () => {
  const h = routed('codex', { codex: OUT, claude: key(), 'acp:kimi': UNKNOWN });
  await assert.rejects(chooseHarness(h.orch, 'top'), (e: any) => {
    assert.equal(e.code, 'no_harness');
    assert.equal(
      e.why,
      'codex: at its usage limit; claude: runs on an API key (billed per use), and automatic switching may use only subscriptions (Settings → General); acp:kimi: how its login is billed is not known, and automatic switching may use only subscriptions (Settings → General)',
    );
    return true;
  });
  // a subscription with usage left is still picked, and the refused ones are said
  const r = await chooseHarness(routed('codex', { codex: OUT, claude: key(), 'acp:kimi': plan(0.3) }).orch, 'top');
  assert.equal(r.harness, 'acp:kimi');
  assert.deepEqual(r.billing, { tier: 'subscription', payPerUse: null });
  assert.equal(r.considered[1].harness, 'claude');
});

test('the parent’s own harness is never refused for its billing: staying is not a switch', async () => {
  const r = await chooseHarness(routed('claude', { claude: key('credits'), codex: OUT, 'acp:kimi': UNKNOWN }).orch, 'top');
  assert.equal(r.harness, 'claude');
  assert.deepEqual(r.billing, { tier: 'payPerUse', payPerUse: 'credits' });
  // but a subscription elsewhere goes before it
  const moved = await chooseHarness(routed('claude', { claude: key(), codex: plan(), 'acp:kimi': UNKNOWN }).orch, 'top');
  assert.equal(moved.harness, 'codex');
  assert.deepEqual(moved.considered[0], { harness: 'claude', why: 'can do it, but runs on an API key (billed per use)' });
});

test('a parent on a key goes before another key: within a tier the parent’s own harness goes first', async () => {
  const r = await chooseHarness(routed('claude', { claude: key(), codex: key(), 'acp:kimi': OUT }, 'subscriptionThenPaid').orch, 'top');
  assert.equal(r.harness, 'claude');
  assert.deepEqual(
    r.considered.find((c: any) => c.harness === 'codex'),
    { harness: 'codex', why: "can do it, but this chat's harness goes first" },
  );
});

test('subscriptions first, then pay per use: a plan, then an unknown login, then a key; a nearly spent plan last', async () => {
  const paid = 'subscriptionThenPaid';
  const unknown = await chooseHarness(routed('codex', { codex: OUT, claude: key(), 'acp:kimi': UNKNOWN }, paid).orch, 'top');
  assert.equal(unknown.harness, 'acp:kimi');
  assert.deepEqual(unknown.considered[1], { harness: 'claude', why: 'can do it, but runs on an API key (billed per use)' });
  assert.match(unknown.reason, /acp:kimi can do it and has usage left \(how its login is billed is not known\)$/);
  const keyed = await chooseHarness(routed('codex', { codex: OUT, claude: key(), 'acp:kimi': OUT }, paid).orch, 'top');
  assert.equal(keyed.harness, 'claude');
  assert.deepEqual(keyed.billing, { tier: 'payPerUse', payPerUse: 'apiKey' });
  const spent = await chooseHarness(routed('codex', { codex: OUT, claude: plan(0.05), 'acp:kimi': key() }, paid).orch, 'top');
  assert.equal(spent.harness, 'acp:kimi', 'a key with room goes before a plan about to run out');
  assert.deepEqual(spent.considered[1], { harness: 'claude', why: 'nearly at its usage limit (5% left)' });
});

test('among subscriptions, one whose usage is measured goes before a plan whose usage is not', async () => {
  const r = await chooseHarness(routed('codex', { codex: OUT, claude: UNKNOWN, 'acp:kimi': plan(0.3) }).orch, 'top');
  assert.equal(r.harness, 'acp:kimi');
  assert.deepEqual(r.considered[1], { harness: 'claude', why: 'can do it, but how much usage it has left is not known' });
});

test('a caller’s billing choice wins over the prefs the orchestrator holds', async () => {
  const h = routed('codex', { codex: OUT, claude: key(), 'acp:kimi': OUT }, 'subscriptionThenPaid');
  await assert.rejects(chooseHarness(h.orch, 'top', { billing: 'subscription' }), { code: 'no_harness' });
  const open = routed('codex', { codex: OUT, claude: key(), 'acp:kimi': OUT });
  assert.equal((await chooseHarness(open.orch, 'top', { billing: 'subscriptionThenPaid' })).harness, 'claude');
});

test('an ACP harness whose quirks declare a plan login is a subscription without a usage reading', async () => {
  const real = acpQuirks.quirks;
  const m = mock.method(acpQuirks, 'quirks', (id: string) => (id === 'kimi' ? { ...real(id), loginBilling: 'subscription' } : real(id)));
  try {
    const r = await chooseHarness(routed('codex', { codex: OUT, claude: key(), 'acp:kimi': UNKNOWN }).orch, 'top');
    assert.equal(r.harness, 'acp:kimi');
    assert.equal(billingWords(r.billing), 'subscription');
  } finally {
    m.mock.restore();
  }
  // Codex or Claude Code with no login listed (a CLI login in the keyring) runs on a plan, not on unknown billing
  const none = await chooseHarness(routed('acp:kimi', { 'acp:kimi': OUT, codex: null, claude: null }).orch, 'top');
  assert.equal(none.harness, 'codex');
  assert.deepEqual(none.billing, { tier: 'subscription', payPerUse: null });
});

test('start_session auto follows the same billing choice', async () => {
  const h = routed('codex', { codex: OUT, claude: key(), 'acp:kimi': UNKNOWN });
  h.userTurn();
  const auto = { background: BACKGROUND, title: 'P', prompt: 'p', use_worktree: false, harness: 'auto' };
  await assert.rejects(h.orch.start('top', auto), { code: 'no_harness' });
});

test('a switch’s notice names each billing in words', () => {
  assert.equal(billingWords({ tier: 'subscription', payPerUse: null }), 'subscription');
  assert.equal(billingWords({ tier: 'unknown', payPerUse: null }), 'billing not known');
  assert.equal(billingWords({ tier: 'payPerUse', payPerUse: 'apiKey' }), 'API key, billed per use');
  assert.equal(billingWords({ tier: 'payPerUse', payPerUse: 'credits' }), 'MoPilot credits, billed per use');
  assert.equal(billingWords({ tier: 'payPerUse', payPerUse: 'somethingNew' }), 'billed per use');
  assert.equal(billingWords({ tier: 'payPerUse', payPerUse: 'toString' }), 'billed per use');
});

test('a quirks file may declare only a subscription login', () => {
  const base = acpQuirks.quirks('kimi');
  assert.deepEqual(acpQuirks.validate({ ...base, loginBilling: 'subscription' }), []);
  assert.deepEqual(acpQuirks.validate({ ...base, loginBilling: 'apiKey' }), ['loginBilling']);
});
