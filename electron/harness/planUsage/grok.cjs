// Grok's plan usage: the billing view Grok's CLI reads, with the sign-in Grok keeps in its auth file, read only. Grok
// owns sign-in and renewal: an expired session is left for Grok to renew on its next use.
const path = require('node:path');
const { unavailable, failed, isRecord, num, text, window, readJsonFile, getJson } = require('./common.cjs');

const DEFAULT_BASE = 'https://cli-chat-proxy.grok.com/v1';
/** The default xAI sign-in; another issuer's entry counts only when there is none. */
const PREFERRED_ISSUER = 'https://auth.x.ai';
/** A session this close to expiring counts as expired. */
const TOKEN_SKEW_MS = 5 * 60_000;
const WEEKLY = 10_080;
const MONTHLY = 43_200;

/**
 * The session to read with from Grok's auth file: the default issuer's (a fresh one first), else another issuer's
 * when the file has no default entry at all.
 * @param {unknown} file @param {number} now
 * @returns {{ token: string, userId: string | null, expiresAt: number | null } | null}
 */
function sessionOf(file, now) {
  if (!isRecord(file)) return null;
  let preferredSeen = false;
  /** @type {{ token: string, userId: string | null, expiresAt: number | null } | null} */
  let expired = null;
  /** @type {{ token: string, userId: string | null, expiresAt: number | null } | null} */
  let other = null;
  for (const [key, entry] of Object.entries(file)) {
    const preferred = key === PREFERRED_ISSUER || key.startsWith(`${PREFERRED_ISSUER}::`);
    preferredSeen ||= preferred;
    const token = isRecord(entry) ? text(entry.key) : null;
    if (!token || !isRecord(entry)) continue;
    const ms = typeof entry.expires_at === 'string' ? Date.parse(entry.expires_at) : Number.NaN;
    const s = { token, userId: text(entry.user_id), expiresAt: Number.isFinite(ms) ? ms : null };
    if (!preferred) other ??= s;
    else if (fresh(s, now)) return s;
    else expired ??= s;
  }
  return expired ?? (preferredSeen ? null : other);
}

/** A session with no expiry is taken as fresh: the billing view refuses it if it isn't. @param {{ expiresAt: number | null }} s @param {number} now */
const fresh = (s, now) => s.expiresAt === null || s.expiresAt - now > TOKEN_SKEW_MS;

/** A money value (`{ val }`) as a number. @param {unknown} v */
const money = (v) => (isRecord(v) ? num(v.val) : null);

/**
 * A billing answer's windows: the weekly credits' percent used when it reports one, else the monthly budget's spend
 * over its limit. Spend with no computable percent is not a window: an unknown figure is never shown as zero.
 * @param {unknown} data @param {number} now
 * @returns {{ windows: import('./common.cjs').Window[], plan: string | null }}
 */
function grokWindows(data, now) {
  const c = isRecord(data) ? (isRecord(data.config) ? data.config : data) : {};
  const period = isRecord(c.currentPeriod) ? c.currentPeriod : {};
  const end = period.end ?? c.billingPeriodEnd;
  const plan = text(c.subscriptionTier);
  const percent = num(c.creditUsagePercent);
  if (percent !== null) return { windows: [window(percent, WEEKLY, end, now)], plan };
  const limit = money(c.monthlyLimit);
  const used = money(c.used);
  if (limit !== null && limit > 0 && used !== null) return { windows: [window((used / limit) * 100, MONTHLY, end, now)], plan };
  return { windows: [], plan };
}

/** @param {import('./common.cjs').ReadContext} ctx @returns {Promise<import('./common.cjs').Reading>} */
async function read(ctx) {
  const home = text(ctx.env.GROK_HOME) ?? path.join(ctx.home, '.grok');
  const file = await readJsonFile(path.join(home, 'auth.json'));
  if (file.status === 'missing') return unavailable('Not signed in to Grok');
  if (file.status === 'error') return failed("Grok's sign-in file can't be read");
  const s = sessionOf(file.value, ctx.now());
  if (!s) return unavailable('Not signed in to Grok');
  if (!fresh(s, ctx.now())) return failed('The Grok sign-in has expired; it renews the next time Grok runs');
  const base = (text(ctx.env.GROK_CLI_CHAT_PROXY_BASE_URL) ?? DEFAULT_BASE).replace(/\/+$/, '');
  const headers = {
    Authorization: `Bearer ${s.token}`,
    'X-XAI-Token-Auth': 'xai-grok-cli',
    ...(s.userId ? { 'x-userid': s.userId } : {}),
  };
  /** @type {string | null} */
  let plan = null;
  // the credits view first; some accounts show their monthly budget only in the default view
  for (const url of [`${base}/billing?format=credits`, `${base}/billing`]) {
    const res = await getJson(ctx.fetch, url, headers);
    if (res.status === 401 || res.status === 403) return failed('Grok refused the usage request; its sign-in may need renewing');
    if (!res.ok) return failed("Grok's usage service didn't answer");
    const got = grokWindows(res.body, ctx.now());
    plan ??= got.plan;
    if (got.windows.length) return { state: 'success', windows: got.windows, plan };
  }
  return unavailable("Grok didn't report a usage percentage for this account");
}

module.exports = { read, sessionOf, grokWindows };
