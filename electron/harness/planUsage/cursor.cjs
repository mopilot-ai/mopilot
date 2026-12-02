// Cursor's plan usage: the sign-in the Cursor app or cursor-agent keeps on this computer, sent to Cursor's own
// usage-summary view, read only. Nothing here refreshes, rotates or writes a sign-in; docs/acp-usage.md.
const path = require('node:path');
const { fs } = require('../../platform/ports/fs.cjs');
const { unavailable, failed, isRecord, num, text, window, readJsonFile, getJson } = require('./common.cjs');

const USAGE_URL = 'https://cursor.com/api/usage-summary';
const ORIGIN = 'https://cursor.com';
/** A monthly plan's cycle when the answer names no usable dates. */
const MONTHLY = 43_200;
/** Cursor's new desktop app keeps TUI state in the same database as the IDE. */
const TOKEN_KEY = 'cursorAuth/accessToken';

/**
 * Where Cursor keeps its sign-in on `platform`: the app's state database and the command line's older auth file.
 * @param {string} home @param {NodeJS.Platform} platform @param {Record<string, string | undefined>} env
 */
function cursorPaths(home, platform, env) {
  if (platform === 'darwin') {
    return {
      stateDb: path.join(home, 'Library', 'Application Support', 'Cursor', 'User', 'globalStorage', 'state.vscdb'),
      authFile: path.join(home, '.cursor', 'auth.json'),
    };
  }
  if (platform === 'win32') {
    const root = text(env.APPDATA) ?? path.join(home, 'AppData', 'Roaming');
    return {
      stateDb: path.join(root, 'Cursor', 'User', 'globalStorage', 'state.vscdb'),
      authFile: path.join(root, 'Cursor', 'auth.json'),
    };
  }
  const root = text(env.XDG_CONFIG_HOME) ?? path.join(home, '.config');
  return {
    stateDb: path.join(root, 'Cursor', 'User', 'globalStorage', 'state.vscdb'),
    authFile: path.join(root, 'cursor', 'auth.json'),
  };
}

const openReadOnly = (/** @type {string} */ file) => new (require('node:sqlite').DatabaseSync)(file, { readOnly: true });

/** The IDE's access token in its state database, or null. @param {string} file @param {(file: string) => any} [open] */
function tokenFromState(file, open = openReadOnly) {
  const db = open(file);
  try {
    const row = db.prepare(`SELECT value FROM ItemTable WHERE key = ?`).get(TOKEN_KEY);
    const value = row?.value;
    const raw = typeof value === 'string' ? value : value instanceof Uint8Array ? Buffer.from(value).toString('utf8') : null;
    // some state databases keep the token JSON-quoted
    let unquoted = raw;
    if (raw?.startsWith('"')) {
      try {
        unquoted = JSON.parse(raw);
      } catch {
        unquoted = null;
      }
    }
    return typeof unquoted === 'string' ? text(unquoted) : null;
  } finally {
    db.close();
  }
}

/**
 * The sign-in to ask with: a cursor-agent auth file first, then the app's state database.
 * `keychain`: only a terminal sign-in in the system keychain exists; `error`: a readable file could not be read.
 * @param {import('./common.cjs').ReadContext} ctx
 * @returns {Promise<{ raw?: string, keychain?: boolean, error?: boolean }>}
 */
async function signInOf(ctx) {
  const files = cursorPaths(ctx.home, ctx.platform ?? process.platform, ctx.env);
  const stored = await readJsonFile(files.authFile);
  const unreadable = stored.status === 'error';
  const keychainOnly = stored.status === 'ok' && isRecord(stored.value) && stored.value.storedIn === 'os-secret-store';
  if (stored.status === 'ok' && isRecord(stored.value)) {
    const raw = text(stored.value.accessToken);
    if (raw) return { raw };
  }
  try {
    await fs.promises.stat(files.stateDb);
  } catch {
    if (unreadable) return { error: true };
    // a terminal sign-in kept out of files: the older auth file says so; without either, nothing is signed in
    return keychainOnly ? { keychain: true } : {};
  }
  try {
    const raw = tokenFromState(files.stateDb);
    if (raw) return { raw };
    return unreadable ? { error: true } : keychainOnly ? { keychain: true } : {};
  } catch {
    return { error: true };
  }
}

/**
 * Cursor's sign-in as a JWT, with the WorkOS subject the dashboard cookie names and its expiry.
 * @param {string} raw @returns {{ raw: string, subject: string, expiresAt: number | null } | null}
 */
function parseToken(raw) {
  const parts = raw.trim().split('.');
  if (parts.length < 2 || !parts[1]) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const p = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    if (!isRecord(p) || !text(p.sub)) return null;
    const exp = num(p.exp);
    return {
      raw: raw.trim(),
      subject: /** @type {string} */ (text(p.sub)),
      expiresAt: exp === null ? null : exp * 1000,
    };
  } catch {
    return null;
  }
}

/** A billing date as milliseconds: epoch seconds, epoch milliseconds or ISO text. @param {unknown} v */
function msOf(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v > 1e12 ? v : v * 1000;
  if (typeof v !== 'string' || !v.trim()) return null;
  if (/^\d+$/.test(v.trim())) return msOf(Number(v));
  const parsed = Date.parse(v);
  return Number.isFinite(parsed) ? parsed : null;
}

/** One pool's used percent: the dashboard's own figure, else used over limit. @param {unknown} pool */
function percentOf(pool) {
  if (!isRecord(pool)) return null;
  const total = num(pool.totalPercentUsed);
  if (total !== null) return total;
  const used = num(pool.used);
  const limit = num(pool.limit);
  return used !== null && limit !== null && limit > 0 ? (used / limit) * 100 : null;
}

/**
 * `usage-summary` as the plan's monthly window: the included allowance, its cycle and the plan name.
 * @param {unknown} body @param {number} now
 * @returns {{ windows: import('./common.cjs').Window[], plan: string | null, unlimited: boolean }}
 */
function usageWindows(body, now) {
  if (!isRecord(body)) return { windows: [], plan: null, unlimited: false };
  const usage = isRecord(body.individualUsage) ? body.individualUsage : {};
  const pool = [usage.plan, usage.overall].find((p) => percentOf(p) !== null) ?? null;
  const used = percentOf(pool);
  const start = msOf(body.billingCycleStart);
  const end = msOf(body.billingCycleEnd);
  const mins = start !== null && end !== null && end > start ? Math.max(1, Math.round((end - start) / 60_000)) : MONTHLY;
  return {
    windows: used === null ? [] : [window(used, mins, end, now)],
    plan: text(body.membershipType),
    unlimited: body.isUnlimited === true,
  };
}

/** @param {import('./common.cjs').ReadContext} ctx @returns {Promise<import('./common.cjs').Reading>} */
async function read(ctx) {
  const signIn = await signInOf(ctx);
  if (signIn.error) return failed("Cursor's sign-in can't be read");
  if (signIn.keychain) {
    return unavailable(
      "Cursor keeps its terminal sign-in in the system keychain, which MoPilot doesn't read; sign in with the Cursor app to see its plan limits",
    );
  }
  if (!signIn.raw) return unavailable('No Cursor sign-in on this computer; sign in with the Cursor app to see its plan limits');
  const token = parseToken(signIn.raw);
  if (token === null) return unavailable("Cursor's sign-in wasn't understood; sign in again to see its plan limits");
  if (token.expiresAt !== null && token.expiresAt <= ctx.now()) {
    return unavailable('Cursor sign-in expired; sign in with the Cursor app to see its plan limits');
  }
  const res = await getJson(ctx.fetch, USAGE_URL, {
    // the dashboard's own cookie: the subject, then the token
    Cookie: `WorkosCursorSessionToken=${encodeURIComponent(token.subject)}%3A%3A${token.raw}`,
    Origin: ORIGIN,
    Referer: `${ORIGIN}/dashboard`,
  });
  if (res.status === 401) return unavailable('Cursor sign-in expired; sign in with the Cursor app to see its plan limits');
  if (res.status === 429) return failed('Cursor usage is rate limited right now');
  if (!res.ok || res.html) return failed("Cursor's usage service didn't answer");
  const u = usageWindows(res.body, ctx.now());
  if (u.unlimited) return unavailable('Cursor reports unlimited usage on this plan');
  return u.windows.length
    ? { state: 'success', windows: u.windows, plan: u.plan }
    : unavailable('Cursor reported no plan limits for this account');
}

module.exports = {
  read,
  parseToken,
  usageWindows,
  cursorPaths,
  tokenFromState,
};
