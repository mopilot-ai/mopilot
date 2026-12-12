// A Claude Code login's own subscription, carried on its Account row while the key setting (a key, credits) bills
// every login (src/harness/accounts.ts ownSubscription). Split out of accounts.test.ts (docs/code-quality.md#file-growth).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { claudeAccounts } = await import('../src/harness/accounts.ts');

const claudeRow = (id: string, email: string, loggedIn = true, sub = 'pro') => ({
  id,
  email,
  subscriptionType: sub,
  organizationType: null,
  rateLimitTier: null,
  loggedIn,
  isDefault: id === 'default',
});

test("a login's own subscription stays known while the key setting bills it", () => {
  const st = { state: 'apikey', bin: '/x', version: null, plan: 'MoPilot credits', email: 'm@example.com', usage: null } as any;
  const pool = (rows: any[]) => ({ active: 'default', autoSwitch: true, login: null, accounts: rows });
  const max = { ...claudeRow('default', 'm@example.com', true, 'max'), authMethod: 'claude.ai' };
  const own = (rows: any[], all: boolean | null) => claudeAccounts(st, pool(rows), {}, all).accounts.map((a) => a.ownPlan);
  // credits bill it, yet it is a signed-in Claude Max: the row still says so
  assert.deepEqual(own([max], true), ['Claude Max']);
  // each login bills as itself: the plan is the row's own, nothing to add
  assert.deepEqual(own([max], false), [undefined]);
  // signed out, a Console login, or no plan reported: no subscription to offer
  assert.deepEqual(own([{ ...max, loggedIn: false, email: 'm@example.com' }], true), [undefined]);
  assert.deepEqual(own([{ ...max, authMethod: 'console' }], true), [undefined]);
  assert.deepEqual(own([{ ...max, subscriptionType: null }], true), [undefined]);
});
