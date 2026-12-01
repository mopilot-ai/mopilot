// Grok's plan usage reader (electron/harness/planUsage/grok.cjs): the session it reads with from Grok's auth file, the
// billing views' windows, and an unknown figure never shown as zero.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const grok = createRequire(import.meta.url)('../electron/harness/planUsage/grok.cjs');
const NOW = Date.parse('2026-11-29T12:00:00Z');
const END = '2026-12-01T00:00:00Z';
const SEC = Date.parse(END) / 1000;
const later = new Date(NOW + 3_600_000).toISOString();
const soon = new Date(NOW + 60_000).toISOString();

const res = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => JSON.stringify(body),
  headers: { get: () => 'application/json' },
});

test("the default issuer's fresh session first, its expired one next, another issuer's only when there is no default", () => {
  const s = (key: string, expires?: string, user?: string) => ({
    key,
    ...(expires ? { expires_at: expires } : {}),
    ...(user ? { user_id: user } : {}),
  });
  assert.deepEqual(grok.sessionOf({ 'https://auth.x.ai': s('fresh', later, 'u1') }, NOW), {
    token: 'fresh',
    userId: 'u1',
    expiresAt: NOW + 3_600_000,
  });
  assert.equal(
    grok.sessionOf({ 'https://auth.x.ai::a': s('old', soon), 'https://auth.x.ai::b': s('new', later), other: s('o') }, NOW)?.token,
    'new',
  );
  assert.equal(grok.sessionOf({ 'https://auth.x.ai::a': s('old', soon), other: s('o') }, NOW)?.token, 'old');
  assert.equal(grok.sessionOf({ other: s('o'), more: s('m') }, NOW)?.token, 'o');
  // a default entry with no token means signed out, not another issuer's session
  assert.equal(grok.sessionOf({ 'https://auth.x.ai': { key: '' }, other: s('o') }, NOW), null);
  assert.equal(grok.sessionOf({ x: 'junk' }, NOW), null);
  assert.equal(grok.sessionOf([], NOW), null);
  // no expiry, or one that isn't a date, counts as fresh
  assert.equal(grok.sessionOf({ 'https://auth.x.ai': { key: 'k', expires_at: 'never' } }, NOW)?.expiresAt, null);
});

test("billing as windows: weekly credits' percent, else the monthly budget; spend with no percent is no window", () => {
  assert.deepEqual(
    grok.grokWindows({ config: { creditUsagePercent: 42, currentPeriod: { end: END }, subscriptionTier: 'SuperGrok' } }, NOW),
    {
      windows: [{ label: 'Weekly', usedPercent: 42, resetsAt: SEC }],
      plan: 'SuperGrok',
    },
  );
  assert.deepEqual(grok.grokWindows({ monthlyLimit: { val: '50' }, used: { val: 10 }, billingPeriodEnd: END }, NOW), {
    windows: [{ label: 'Monthly', usedPercent: 20, resetsAt: SEC }],
    plan: null,
  });
  assert.deepEqual(grok.grokWindows({ monthlyLimit: { val: 0 }, used: { val: 1 } }, NOW).windows, []);
  assert.deepEqual(grok.grokWindows({ monthlyLimit: 'x', used: { val: 1 } }, NOW).windows, []);
  assert.deepEqual(grok.grokWindows({ used: { val: 3 } }, NOW).windows, []);
  assert.deepEqual(grok.grokWindows(null, NOW), { windows: [], plan: null });
});

function auth(t: { after: (f: () => void) => void }, body?: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-usage-grok-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (body !== undefined) {
    fs.mkdirSync(path.join(dir, '.grok'));
    fs.writeFileSync(path.join(dir, '.grok', 'auth.json'), body);
  }
  return dir;
}
const ctx = (home: string, fetch: any, env: Record<string, string> = {}) => ({ env, home, now: () => NOW, fetch, bin: null, run: null });
const never = async () => assert.fail('no request without a usable session');

test("a read asks the credits view with Grok's headers, then the default view, and names the plan", async (t) => {
  const home = auth(t, JSON.stringify({ 'https://auth.x.ai': { key: 'tok', user_id: 'u1', expires_at: later } }));
  const asked: any[] = [];
  let answers = [res(200, { config: { subscriptionTier: 'Heavy' } }), res(200, { monthlyLimit: { val: 10 }, used: { val: 5 } })];
  const fetch = async (url: string, init: any) => (asked.push([url, init.headers]), answers.shift());
  assert.deepEqual(await grok.read(ctx(home, fetch)), {
    state: 'success',
    windows: [{ label: 'Monthly', usedPercent: 50, resetsAt: null }],
    plan: 'Heavy',
  });
  assert.deepEqual(
    asked.map((a) => a[0]),
    ['https://cli-chat-proxy.grok.com/v1/billing?format=credits', 'https://cli-chat-proxy.grok.com/v1/billing'],
  );
  assert.deepEqual(asked[0][1], {
    Accept: 'application/json',
    Authorization: 'Bearer tok',
    'X-XAI-Token-Auth': 'xai-grok-cli',
    'x-userid': 'u1',
  });
  // neither view has a figure: unknown, not zero
  answers = [res(200, {}), res(200, {})];
  assert.deepEqual(await grok.read(ctx(home, fetch)), {
    state: 'unavailable',
    reason: "Grok didn't report a usage percentage for this account",
  });
  answers = [res(401, {})];
  assert.deepEqual(await grok.read(ctx(home, fetch)), {
    state: 'error',
    reason: 'Grok refused the usage request; its sign-in may need renewing',
  });
  answers = [res(403, {})];
  assert.deepEqual(await grok.read(ctx(home, fetch)), {
    state: 'error',
    reason: 'Grok refused the usage request; its sign-in may need renewing',
  });
  answers = [res(500, {})];
  assert.deepEqual(await grok.read(ctx(home, fetch)), { state: 'error', reason: "Grok's usage service didn't answer" });
  // the base Grok's environment names, and no user header without a user
  const plain = auth(t, JSON.stringify({ 'https://auth.x.ai': { key: 'k' } }));
  answers = [res(200, { creditUsagePercent: 1 })];
  const env = { GROK_HOME: path.join(plain, '.grok'), GROK_CLI_CHAT_PROXY_BASE_URL: 'https://proxy.example/v1/' };
  assert.equal((await grok.read(ctx(home, fetch, env))).state, 'success');
  assert.equal(asked.at(-1)[0], 'https://proxy.example/v1/billing?format=credits');
  assert.equal('x-userid' in asked.at(-1)[1], false);
});

test('a missing, unreadable, empty or expired sign-in is said, and asks nothing', async (t) => {
  assert.deepEqual(await grok.read(ctx(auth(t), never)), { state: 'unavailable', reason: 'Not signed in to Grok' });
  assert.deepEqual(await grok.read(ctx(auth(t, '{'), never)), { state: 'error', reason: "Grok's sign-in file can't be read" });
  assert.deepEqual(await grok.read(ctx(auth(t, '{}'), never)), { state: 'unavailable', reason: 'Not signed in to Grok' });
  assert.deepEqual(await grok.read(ctx(auth(t, JSON.stringify({ 'https://auth.x.ai': { key: 'k', expires_at: soon } })), never)), {
    state: 'error',
    reason: 'The Grok sign-in has expired; it renews the next time Grok runs',
  });
});
