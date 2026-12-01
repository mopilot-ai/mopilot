// Kimi Code's plan usage reader (electron/harness/planUsage/kimi.cjs): the token and URL Kimi Code itself picks, its
// windows from /usages, and a read that leaves an expired or missing sign-in to Kimi Code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const kimi = createRequire(import.meta.url)('../electron/harness/planUsage/kimi.cjs');
const NOW = Date.parse('2026-11-29T12:00:00Z');
const ISO = '2026-11-29T15:00:00Z';
const SEC = Date.parse(ISO) / 1000;

const res = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => JSON.stringify(body),
  headers: { get: () => 'application/json' },
});

function home(t: { after: (f: () => void) => void }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-usage-kimi-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (rel: string, body: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  };
  return { dir, put };
}

const ctx = (dir: string, fetch: any, env: Record<string, string> = {}) => ({
  env,
  home: dir,
  now: () => NOW,
  fetch,
  bin: null,
  run: null,
});

test('the token file and usage URL follow Kimi Code: defaults, its config, then its environment', () => {
  assert.deepEqual(kimi.runtimeAuth('', {}), { tokenName: 'kimi-code', usageUrl: 'https://api.kimi.com/coding/v1/usages' });
  // config that isn't TOML, or names no managed provider, is the default
  assert.equal(kimi.runtimeAuth('[[[', {}).tokenName, 'kimi-code');
  assert.equal(kimi.runtimeAuth('[providers]\nx = 1', {}).tokenName, 'kimi-code');
  assert.equal(kimi.runtimeAuth('providers = 1', {}).tokenName, 'kimi-code');
  assert.equal(kimi.runtimeAuth('[providers]\n"managed:kimi-code" = 3', {}).tokenName, 'kimi-code');
  const scope = (host: string, base: string) =>
    `kimi-code-env-${crypto
      .createHash('sha256')
      .update(JSON.stringify({ oauthHost: host, baseUrl: base }))
      .digest('hex')
      .slice(0, 16)}`;
  const config =
    '[providers."managed:kimi-code"]\nbase_url = "https://k.example/v1/"\n[providers."managed:kimi-code".oauth]\noauth_host = "https://auth.example"';
  assert.deepEqual(kimi.runtimeAuth(config, {}), {
    tokenName: scope('https://auth.example', 'https://k.example/v1'),
    usageUrl: 'https://k.example/v1/usages',
  });
  // the environment wins over the config, the config's OAuth host then ignored
  assert.deepEqual(kimi.runtimeAuth(config, { KIMI_CODE_BASE_URL: 'https://e.example/' }), {
    tokenName: scope('https://auth.kimi.com', 'https://e.example'),
    usageUrl: 'https://e.example/usages',
  });
  assert.equal(
    kimi.runtimeAuth('', { KIMI_OAUTH_HOST: 'https://o.example/' }).tokenName,
    scope('https://o.example', 'https://api.kimi.com/coding/v1'),
  );
  assert.equal(kimi.runtimeAuth('', { KIMI_CODE_OAUTH_HOST: 'https://auth.kimi.com' }).tokenName, 'kimi-code');
  // an OAuth table without a host is the default host
  assert.equal(kimi.runtimeAuth('[providers."managed:kimi-code"]\noauth = 1', {}).tokenName, 'kimi-code');
});

test('/usages as windows: rolling limits by their length, the weekly usage, the monthly ratio', () => {
  const windows = kimi.kimiWindows(
    {
      limits: [
        { window: { duration: 300, timeUnit: 'TIME_UNIT_MINUTE' }, detail: { limit: '100', remaining: '40', resetTime: ISO } },
        { window: { duration: 2, timeUnit: 'HOUR' }, detail: { limit: 10, used: 1 } },
        { window: { duration: 1, timeUnit: 'DAY' }, detail: { limit: 10, used: 5, resetAt: ISO } },
        { window: { duration: 7200, timeUnit: 'SECOND' }, detail: { limit: 0, used: 1 } },
        { window: { duration: 120 }, detail: { limit: 10, used: 3 } },
        { window: { duration: 'x' }, detail: { limit: 10, used: 2 } },
        { detail: { limit: 10 } },
        { window: 3, detail: { limit: 4, used: 1 } },
        'junk',
      ],
      usage: { limit: 1000, used: 250, resetTime: ISO },
      usages: { limit_month_total: { used_ratio: '0.5', reset_time: ISO } },
    },
    NOW,
  );
  assert.deepEqual(windows, [
    { label: '5h', usedPercent: 60, resetsAt: SEC },
    { label: '2h', usedPercent: 10, resetsAt: null },
    { label: '1d', usedPercent: 50, resetsAt: SEC },
    { label: '2h', usedPercent: 30, resetsAt: null },
    { label: '5h', usedPercent: 20, resetsAt: null },
    { label: '5h', usedPercent: 25, resetsAt: null },
    { label: 'Weekly', usedPercent: 25, resetsAt: SEC },
    { label: 'Monthly', usedPercent: 50, resetsAt: SEC },
  ]);
  // a weekly limit among the rolling ones isn't shown twice
  const weeklyTwice = kimi.kimiWindows(
    { limits: [{ window: { duration: 7, timeUnit: 'DAY' }, detail: { limit: 1, used: 0 } }], usage: { limit: 1, used: 1 } },
    NOW,
  );
  assert.deepEqual(weeklyTwice, [{ label: 'Weekly', usedPercent: 0, resetsAt: null }]);
  assert.deepEqual(kimi.kimiWindows(null, NOW), []);
  assert.deepEqual(kimi.kimiWindows({ limits: 'x', usage: 'x', usages: 'x' }, NOW), []);
  assert.deepEqual(kimi.kimiWindows({ usages: { limit_month_total: { used_ratio: 'x' } } }, NOW), []);
  assert.deepEqual(kimi.kimiWindows({ usage: { limit: 'x', used: 1 } }, NOW), []);
});

test('a read asks /usages with the stored token, read only, and maps the answer', async (t) => {
  const { dir, put } = home(t);
  put('.kimi-code/credentials/kimi-code.json', JSON.stringify({ access_token: 'tok', expires_at: NOW / 1000 + 3600, refresh_token: 'r' }));
  const before = fs.readFileSync(path.join(dir, '.kimi-code/credentials/kimi-code.json'), 'utf8');
  const asked: any[] = [];
  const fetch = async (url: string, init: any) => (
    asked.push([url, init.headers.Authorization]), res(200, { usage: { limit: 10, used: 4 } })
  );
  assert.deepEqual(await kimi.read(ctx(dir, fetch)), { state: 'success', windows: [{ label: 'Weekly', usedPercent: 40, resetsAt: null }] });
  assert.deepEqual(asked, [['https://api.kimi.com/coding/v1/usages', 'Bearer tok']]);
  assert.equal(fs.readFileSync(path.join(dir, '.kimi-code/credentials/kimi-code.json'), 'utf8'), before);
  // an answer with no windows has nothing to meter
  assert.deepEqual(await kimi.read(ctx(dir, async () => res(200, {}))), {
    state: 'unavailable',
    reason: 'Kimi Code reported no plan limits for this account',
  });
  assert.deepEqual(await kimi.read(ctx(dir, async () => res(401, {}))), {
    state: 'error',
    reason: 'Kimi Code refused the usage request; its sign-in may need renewing',
  });
  assert.deepEqual(await kimi.read(ctx(dir, async () => res(403, {}))), {
    state: 'error',
    reason: 'Kimi Code refused the usage request; its sign-in may need renewing',
  });
  assert.deepEqual(await kimi.read(ctx(dir, async () => res(502, {}))), {
    state: 'error',
    reason: "Kimi Code's usage service didn't answer",
  });
});

test("an expired or missing token is left for Kimi Code to renew, and an older home is read when the new one isn't there", async (t) => {
  const { dir, put } = home(t);
  const never = async () => assert.fail('no request without a usable token');
  assert.deepEqual(await kimi.read(ctx(dir, never)), { state: 'unavailable', reason: 'Not signed in to Kimi Code' });
  put('.kimi/credentials/kimi-code.json', JSON.stringify({ access_token: 'old', expires_at: NOW / 1000 + 2 }));
  assert.deepEqual(await kimi.read(ctx(dir, never)), {
    state: 'error',
    reason: 'The Kimi Code sign-in has expired; it renews the next time Kimi Code runs',
  });
  put('.kimi/credentials/kimi-code.json', JSON.stringify({ access_token: 'old' }));
  assert.equal((await kimi.read(ctx(dir, never))).state, 'error');
  // a config that can't be read is Kimi Code's defaults: the default token file
  fs.mkdirSync(path.join(dir, '.kimi', 'config.toml'));
  assert.equal((await kimi.read(ctx(dir, never))).state, 'error');
  put('.kimi/credentials/kimi-code.json', JSON.stringify({ access_token: ' ', expires_at: NOW / 1000 + 3600 }));
  assert.deepEqual(await kimi.read(ctx(dir, never)), { state: 'unavailable', reason: 'Not signed in to Kimi Code' });
  put('.kimi/credentials/kimi-code.json', '[1]');
  assert.deepEqual(await kimi.read(ctx(dir, never)), { state: 'error', reason: "Kimi Code's sign-in file can't be read" });
  put('.kimi/credentials/kimi-code.json', '{');
  assert.deepEqual(await kimi.read(ctx(dir, never)), { state: 'error', reason: "Kimi Code's sign-in file can't be read" });
  // the homes the environment names, including a readable config.toml
  put('custom/config.toml', '[providers]\nx = 1\n');
  put('custom/credentials/kimi-code.json', JSON.stringify({ access_token: 'c', expires_at: NOW / 1000 + 3600 }));
  const seen: string[] = [];
  const fetch = async (_u: string, init: any) => (seen.push(init.headers.Authorization), res(200, { usage: { limit: 1, used: 1 } }));
  assert.equal((await kimi.read(ctx(dir, fetch, { KIMI_CODE_HOME: path.join(dir, 'custom') }))).state, 'success');
  assert.equal(
    (await kimi.read(ctx(dir, fetch, { KIMI_CODE_HOME: path.join(dir, 'none'), KIMI_SHARE_DIR: path.join(dir, 'custom') }))).state,
    'success',
  );
  assert.deepEqual(seen, ['Bearer c', 'Bearer c']);
});
