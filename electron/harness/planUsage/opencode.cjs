// opencode's plan usage: an OpenCode Go plan's windows from opencode.ai, asked with the Go key or OpenCode Console
// sign-in opencode keeps (its SQLite credential table in 2.x, auth.json in 1.x), read only. opencode renews its own
// sign-in; free models and other providers have no plan to meter.
const path = require('node:path');
const { fs } = require('../../platform/ports/fs.cjs');
const { unavailable, failed, isRecord, num, text, window, readJsonFile, parseJson, getJson } = require('./common.cjs');

const USAGE_URL = 'https://opencode.ai/zen/go/v1/usage';
const GO = 'opencode-go';
const CONSOLE = 'opencode';
/** The usage URL is fixed on opencode.ai: a token another console minted is never sent there. */
const CONSOLE_HOSTS = new Set(['opencode.ai', 'console.opencode.ai']);
/** opencode's own credential order. */
const ORDER = 'ORDER BY active DESC, time_created DESC, id DESC';
const SESSION = 300;
const WEEKLY = 10_080;
const MONTHLY = 43_200;

/** @typedef {{ key: string, orgId?: string }} Credential */

/** opencode's data folder. @param {import('./common.cjs').ReadContext} ctx */
const dataDir = (ctx) => path.join(text(ctx.env.XDG_DATA_HOME) ?? path.join(ctx.home, '.local', 'share'), 'opencode');

/** The credential databases opencode 2.x may use: OPENCODE_DB when it names a file, else its data folder's. @param {import('./common.cjs').ReadContext} ctx */
async function databases(ctx) {
  const chosen = text(ctx.env.OPENCODE_DB);
  if (chosen === ':memory:') return [];
  if (chosen && path.isAbsolute(chosen)) return [chosen];
  const dir = dataDir(ctx);
  const names = await fs.promises.readdir(dir).catch(() => /** @type {string[]} */ ([]));
  return names
    .filter((n) => /^opencode[\w.-]*\.db$/.test(n))
    .sort((a, b) => (a === 'opencode.db' ? -1 : b === 'opencode.db' ? 1 : a.localeCompare(b)))
    .map((n) => path.join(dir, n));
}

/** A credential row's JSON value. @param {unknown} row */
function valueOf(row) {
  if (!isRecord(row) || typeof row.value !== 'string') return null;
  try {
    const v = JSON.parse(row.value);
    return isRecord(v) ? v : null;
  } catch {
    return null;
  }
}

/** A Console sign-in usable for Go usage: unexpired, from opencode.ai's console, scoped to an org. @param {Record<string, unknown>} v @param {number} now */
function consoleCredential(v, now) {
  const expires = num(v.expires);
  if (v.type === 'oauth' && expires !== null && expires !== 0 && expires <= now) return null;
  const key = text(v.type === 'oauth' ? v.access : v.type === 'key' ? v.key : null);
  const meta = isRecord(v.metadata) ? v.metadata : {};
  /** @type {string | null} */
  let host = null;
  try {
    const url = meta.server === undefined ? null : new URL(String(meta.server));
    host = url === null ? 'opencode.ai' : url.protocol === 'https:' && url.port === '' ? url.hostname : null;
  } catch {
    host = null;
  }
  const orgId = text(meta.orgID);
  return key && orgId && host && CONSOLE_HOSTS.has(host) ? { key, orgId } : null;
}

/**
 * What one opencode 2.x database holds: a /connect Go key, else its active Console sign-in.
 * @param {string} file @param {(file: string) => any} open @param {number} now
 * @returns {{ go: Credential | null, login: Credential | null }}
 */
function fromDatabase(file, open, now) {
  const db = open(file);
  try {
    const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'credential'").get();
    if (!has) return { go: null, login: null };
    for (const row of db.prepare(`SELECT value FROM credential WHERE integration_id = ? ${ORDER} LIMIT 8`).all(GO)) {
      const v = valueOf(row);
      const key = v?.type === 'key' ? text(v.key) : null;
      if (key) return { go: { key }, login: null };
    }
    const v = valueOf(db.prepare(`SELECT value FROM credential WHERE integration_id = ? ${ORDER} LIMIT 1`).get(CONSOLE));
    return { go: null, login: v ? consoleCredential(v, now) : null };
  } finally {
    db.close();
  }
}

/** A Go key in opencode 1.x's auth (OPENCODE_AUTH_CONTENT, else auth.json). @param {import('./common.cjs').ReadContext} ctx */
async function fromAuthFile(ctx) {
  const goKey = (/** @type {unknown} */ auth) => {
    const e = isRecord(auth) ? auth[GO] : null;
    return isRecord(e) && e.type === 'api' ? text(e.key) : null;
  };
  // opencode ignores inline auth that isn't JSON and reads auth.json
  const inline = ctx.env.OPENCODE_AUTH_CONTENT ? parseJson(ctx.env.OPENCODE_AUTH_CONTENT) : null;
  if (inline !== null) return goKey(inline);
  const file = await readJsonFile(path.join(dataDir(ctx), 'auth.json'));
  return file.status === 'ok' ? goKey(file.value) : null;
}

/**
 * The credential to ask with: a Go key (2.x database, 1.x auth, then OPENCODE_API_KEY), else a Console sign-in, which is
 * often Zen-only and so must not mask a working Go key. `unreadable`: a database that may hold one couldn't be read.
 * @param {import('./common.cjs').ReadContext} ctx @param {(file: string) => any} open
 * @returns {Promise<{ credential: Credential | null, unreadable: boolean }>}
 */
async function credentialOf(ctx, open) {
  /** @type {Credential | null} */
  let login = null;
  let unreadable = false;
  for (const file of await databases(ctx)) {
    try {
      const got = fromDatabase(file, open, ctx.now());
      if (got.go) return { credential: got.go, unreadable: false };
      login ??= got.login;
    } catch {
      unreadable = true;
    }
  }
  const authKey = await fromAuthFile(ctx);
  if (authKey) return { credential: { key: authKey }, unreadable: false };
  const envKey = text(ctx.env.OPENCODE_API_KEY);
  // an unreadable database may hold the Go key; OPENCODE_API_KEY may be a Zen key
  if (envKey && !unreadable) return { credential: { key: envKey }, unreadable: false };
  return { credential: login, unreadable };
}

/** A Go usage meter (`{ percent, resetsAt }`) as a window. @param {unknown} m @param {number} mins @param {number} now */
function meter(m, mins, now) {
  const p = isRecord(m) ? num(m.percent) : null;
  return p === null || !isRecord(m) ? null : window(p, mins, m.resetsAt, now);
}

/** Go's usage answer as windows: rolling 5-hour, weekly, monthly. @param {unknown} body @param {number} now */
function goWindows(body, now) {
  const u = isRecord(body) && isRecord(body.usage) ? body.usage : null;
  if (!u) return [];
  return [meter(u.rolling, SESSION, now), meter(u.weekly, WEEKLY, now), meter(u.monthly, MONTHLY, now)].filter((w) => w !== null);
}

/** @param {unknown} body */
const errorType = (body) => (isRecord(body) && isRecord(body.error) ? text(body.error.type) : null);

const openReadOnly = (/** @type {string} */ file) => new (require('node:sqlite').DatabaseSync)(file, { readOnly: true });

/** @param {import('./common.cjs').ReadContext} ctx @param {(file: string) => any} [open] @returns {Promise<import('./common.cjs').Reading>} */
async function read(ctx, open = openReadOnly) {
  const { credential, unreadable } = await credentialOf(ctx, open);
  if (!credential) return unreadable ? failed("opencode's sign-in can't be read") : unavailable('No OpenCode Go plan to meter');
  const res = await getJson(ctx.fetch, USAGE_URL, {
    Authorization: `Bearer ${credential.key}`,
    // a Console sign-in can span orgs: the request names the one it reads
    ...(credential.orgId ? { 'x-opencode-org-id': credential.orgId } : {}),
  });
  const type = errorType(res.body);
  // opencode reads any 403 for a Console org as no Go plan there
  if (type === 'EntitlementError' || (credential.orgId && res.status === 403)) return unavailable('No OpenCode Go plan on this account');
  if (type === 'AuthError' || res.status === 401 || (res.ok && res.html)) return failed('opencode refused the usage request');
  if (!res.ok) return failed("OpenCode Go's usage service didn't answer");
  const windows = goWindows(res.body, ctx.now());
  return windows.length ? { state: 'success', windows } : failed("The OpenCode Go usage answer wasn't understood");
}

/** A Go plan meters only the models opencode runs through Go: its windows are shown, but never say opencode is out. */
const drivesLimits = false;

module.exports = { read, drivesLimits, credentialOf, goWindows, consoleCredential };
