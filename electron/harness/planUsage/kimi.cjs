// Kimi Code's plan usage: GET <base>/usages with the access token Kimi Code keeps in its home, read only. Kimi owns its
// rotating refresh token: an expired access token is left for Kimi to renew on its next use, never refreshed here.
const path = require('node:path');
const crypto = require('node:crypto');
const { parse: parseToml } = require('smol-toml');
const { unavailable, failed, isRecord, num, text, window, readJsonFile, readTextFile, getJson } = require('./common.cjs');

const DEFAULT_OAUTH_HOST = 'https://auth.kimi.com';
const DEFAULT_BASE_URL = 'https://api.kimi.com/coding/v1';
/** Kimi's 5-hour session, weekly and monthly windows, in minutes. */
const SESSION = 300;
const WEEKLY = 10_080;
const MONTHLY = 43_200;

const trimSlashes = (/** @type {string} */ s) => s.replace(/\/+$/, '');

/** Kimi Code's homes, newest layout first: KIMI_CODE_HOME or ~/.kimi-code (2.x), then KIMI_SHARE_DIR or ~/.kimi. */
function homes(/** @type {import('./common.cjs').ReadContext} */ ctx) {
  return [text(ctx.env.KIMI_CODE_HOME) ?? path.join(ctx.home, '.kimi-code'), text(ctx.env.KIMI_SHARE_DIR) ?? path.join(ctx.home, '.kimi')];
}

/**
 * Which stored token and usage URL Kimi Code itself uses, from its config and environment: the managed provider's base
 * URL and OAuth host pick the token file (the CLI names a non-default pair's file by a hash of the two).
 * @param {string} configToml @param {Record<string, string | undefined>} env
 */
function runtimeAuth(configToml, env) {
  /** @type {Record<string, unknown> | null} */
  let provider = null;
  try {
    const parsed = parseToml(configToml);
    const p = isRecord(parsed.providers) ? parsed.providers['managed:kimi-code'] : null;
    provider = isRecord(p) ? p : null;
  } catch {
    provider = null;
  }
  const envBase = env.KIMI_CODE_BASE_URL;
  const envHost = env.KIMI_CODE_OAUTH_HOST ?? env.KIMI_OAUTH_HOST;
  const override = envBase !== undefined || envHost !== undefined;
  const base = trimSlashes(envBase ?? text(provider?.base_url) ?? DEFAULT_BASE_URL);
  const oauth = isRecord(provider?.oauth) ? text(provider.oauth.oauth_host) : null;
  const host = trimSlashes((override ? envHost : oauth)?.trim() || DEFAULT_OAUTH_HOST);
  const shared = host === DEFAULT_OAUTH_HOST && base === DEFAULT_BASE_URL;
  // key order matters: the CLI hashes JSON.stringify({ oauthHost, baseUrl })
  const scope = JSON.stringify({ oauthHost: host, baseUrl: base });
  return {
    tokenName: shared ? 'kimi-code' : `kimi-code-env-${crypto.createHash('sha256').update(scope).digest('hex').slice(0, 16)}`,
    usageUrl: `${base}/usages`,
  };
}

/** One limit's detail as a window: used over limit (or limit less remaining). @param {unknown} d @param {number} mins @param {number} now */
function detailWindow(d, mins, now) {
  if (!isRecord(d)) return null;
  const limit = num(d.limit);
  const remaining = num(d.remaining);
  const used = num(d.used) ?? (remaining !== null && limit !== null ? limit - remaining : null);
  if (limit === null || limit <= 0 || used === null) return null;
  return window((used / limit) * 100, mins, d.resetTime ?? d.resetAt, now);
}

/** A limit's window length in minutes. @param {unknown} w */
function minutesOf(w) {
  if (!isRecord(w)) return null;
  const n = num(w.duration);
  if (n === null) return null;
  const unit = String(w.timeUnit ?? '').toUpperCase();
  if (unit.includes('SECOND')) return Math.round(n / 60);
  if (unit.includes('HOUR')) return n * 60;
  if (unit.includes('DAY')) return n * 1440;
  return n;
}

/**
 * Kimi's /usages answer as windows, shortest first: its rolling limits (the 5-hour session among them), the weekly
 * `usage`, and the monthly pool's 0..1 ratio.
 * @param {unknown} data @param {number} now
 * @returns {import('./common.cjs').Window[]}
 */
function kimiWindows(data, now) {
  if (!isRecord(data)) return [];
  const out = [];
  for (const l of Array.isArray(data.limits) ? data.limits : []) {
    if (!isRecord(l)) continue;
    const w = detailWindow(l.detail, minutesOf(l.window) ?? SESSION, now);
    if (w) out.push(w);
  }
  const weekly = detailWindow(data.usage, WEEKLY, now);
  if (weekly && !out.some((w) => w.label === weekly.label)) out.push(weekly);
  const month = isRecord(data.usages) && isRecord(data.usages.limit_month_total) ? data.usages.limit_month_total : null;
  const ratio = num(month?.used_ratio);
  if (ratio !== null) out.push(window(ratio * 100, MONTHLY, month?.reset_time, now));
  return out;
}

/** @param {import('./common.cjs').ReadContext} ctx @returns {Promise<import('./common.cjs').Reading>} */
async function read(ctx) {
  for (const home of homes(ctx)) {
    // no config, or one that can't be read, is Kimi Code's defaults (as Kimi Code reads it)
    const config = await readTextFile(path.join(home, 'config.toml'));
    const auth = runtimeAuth(config.status === 'ok' ? config.text : '', ctx.env);
    const file = await readJsonFile(path.join(home, 'credentials', `${auth.tokenName}.json`));
    if (file.status === 'missing') continue;
    if (file.status === 'error' || !isRecord(file.value)) return failed("Kimi Code's sign-in file can't be read");
    const token = text(file.value.access_token);
    const expires = num(file.value.expires_at);
    if (!token) return unavailable('Not signed in to Kimi Code');
    // leave a little skew for a request in flight; Kimi renews the token on its next use
    if (expires === null || expires - ctx.now() / 1000 <= 5)
      return failed('The Kimi Code sign-in has expired; it renews the next time Kimi Code runs');
    const res = await getJson(ctx.fetch, auth.usageUrl, { Authorization: `Bearer ${token}` });
    if (res.status === 401 || res.status === 403) return failed('Kimi Code refused the usage request; its sign-in may need renewing');
    if (!res.ok) return failed("Kimi Code's usage service didn't answer");
    const windows = kimiWindows(res.body, ctx.now());
    return windows.length ? { state: 'success', windows } : unavailable('Kimi Code reported no plan limits for this account');
  }
  return unavailable('Not signed in to Kimi Code');
}

module.exports = { read, runtimeAuth, kimiWindows };
