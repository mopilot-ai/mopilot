// What the basic-tier plan usage readers share: their reading shape, a window from a percent, a capped JSON file read and
// a token-authenticated JSON request with a deadline. Nothing here writes a harness's files or logs a credential.
const { fs } = require('../../platform/ports/fs.cjs');
const { noteIgnored } = require('../../ignored.cjs');

/** A credential file larger than this isn't one. */
const MAX_FILE_BYTES = 1_000_000;
/** A usage answer larger than this isn't one. */
const MAX_BODY_CHARS = 1_000_000;
/** How long one usage request may take. */
const REQUEST_TIMEOUT_MS = 10_000;
/** A reset further ahead than this is not believed. */
const MAX_RESET_MS = 45 * 86_400_000;

/**
 * @typedef {{ label: string, usedPercent: number, resetsAt: number | null }} Window
 * @typedef {{ state: 'success', windows: Window[], plan?: string | null }
 *   | { state: 'unavailable', reason: string }
 *   | { state: 'error', reason: string }} Reading
 *   success: its windows; unavailable: nothing to meter (signed out, no plan, a CLI too old), and asking again soon
 *   won't change that; error: the read failed, so it backs off and the last good windows stay
 * @typedef {{ env: Record<string, string | undefined>, home: string, now: () => number,
 *   platform?: NodeJS.Platform,
 *   fetch: (url: string, init: { headers: Record<string, string>, signal: AbortSignal }) => Promise<{ ok: boolean, status: number, text: () => Promise<string>, headers: { get: (k: string) => string | null } }>,
 *   bin: string | null,
 *   run: (argv: string[], o: { env: Record<string, string | undefined>, timeoutMs: number, maxOutput?: number }) => Promise<{ code: number | null, output: string, timedOut: boolean }> }} ReadContext
 */

/** @param {string} reason @returns {{ state: 'unavailable', reason: string }} */
const unavailable = (reason) => ({ state: 'unavailable', reason });
/** @param {string} reason @returns {{ state: 'error', reason: string }} */
const failed = (reason) => ({ state: 'error', reason });

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A finite number from a number or a numeric string, else null. @param {unknown} v */
function num(v) {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : null;
}

/** A trimmed non-empty string, else null. @param {unknown} v */
const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** A reset time (ISO text or ms) as unix seconds, or null when it isn't one or is implausibly far. @param {unknown} v @param {number} now */
function resetSec(v, now) {
  const ms = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Date.parse(v) : Number.NaN;
  return Number.isFinite(ms) && ms > 0 && ms - now <= MAX_RESET_MS ? Math.floor(ms / 1000) : null;
}

/** A window's short name from its length in minutes, as the meters name them: 45m, 5h, 2d, Weekly, Monthly. @param {number | null} mins */
function windowName(mins) {
  if (!mins || mins <= 0) return 'Limit';
  if (mins < 60) return `${Math.round(mins)}m`;
  if (mins < 1440) return `${Math.round(mins / 60)}h`;
  if (mins >= 40_000) return 'Monthly';
  if (mins >= 10_000) return 'Weekly';
  return `${Math.round(mins / 1440)}d`;
}

/**
 * A window from its percent used (clamped to 0-100), its length and its reset.
 * @param {number} usedPercent @param {number | null} mins @param {unknown} reset @param {number} now
 * @returns {Window}
 */
const window = (usedPercent, mins, reset, now) => ({
  label: windowName(mins),
  usedPercent: Math.min(100, Math.max(0, usedPercent)),
  resetsAt: resetSec(reset, now),
});

/**
 * A JSON file's value: `missing` when it isn't there, `error` when it can't be read or isn't JSON (with a fixed reason,
 * never the path or content).
 * @param {string} file
 * @returns {Promise<{ status: 'ok', value: unknown } | { status: 'missing' } | { status: 'error' }>}
 */
async function readJsonFile(file) {
  try {
    const raw = await fs.promises.readFile(file, 'utf8');
    if (raw.length > MAX_FILE_BYTES) return { status: 'error' };
    return { status: 'ok', value: JSON.parse(raw) };
  } catch (e) {
    const code = /** @type {{ code?: string }} */ (e)?.code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? { status: 'missing' } : { status: 'error' };
  }
}

/**
 * GET `url` with `headers`, within REQUEST_TIMEOUT_MS. The answer's status and parsed JSON body (null when it isn't
 * JSON); a request that fails to complete rejects with a fixed message, so nothing the request carried is passed on.
 * @param {ReadContext['fetch']} fetch @param {string} url @param {Record<string, string>} headers
 * @returns {Promise<{ status: number, ok: boolean, body: unknown, html: boolean }>}
 */
async function getJson(fetch, url, headers) {
  let res;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (e) {
    const timedOut = /** @type {{ name?: string }} */ (e)?.name === 'TimeoutError';
    throw new UsageRequestError(timedOut ? 'The usage request timed out' : 'The usage request did not complete');
  }
  const raw = await bodyText(res);
  return {
    status: res.status,
    ok: res.ok,
    body: raw === null ? null : parseJson(raw),
    html: !!res.headers.get('content-type')?.includes('text/html'),
  };
}

/** A usage request that didn't complete: its reason is fixed text, safe to show. */
class UsageRequestError extends Error {
  /** @param {string} reason */
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

/** An answer's body, or null when it can't be read or is too large to be a usage answer. @param {{ text: () => Promise<string> }} res */
async function bodyText(res) {
  try {
    const raw = await res.text();
    return raw && raw.length <= MAX_BODY_CHARS ? raw : null;
  } catch (e) {
    noteIgnored("read a plan usage answer's body", e);
    return null;
  }
}

/** JSON text's value, or null when it isn't JSON (the parse error, which quotes the text, is not kept). @param {string} raw */
function parseJson(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * A text file's content: `missing` when it isn't there, `error` when it can't be read.
 * @param {string} file
 * @returns {Promise<{ status: 'ok', text: string } | { status: 'missing' } | { status: 'error' }>}
 */
async function readTextFile(file) {
  try {
    return { status: 'ok', text: await fs.promises.readFile(file, 'utf8') };
  } catch (e) {
    const code = /** @type {{ code?: string }} */ (e)?.code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? { status: 'missing' } : { status: 'error' };
  }
}

module.exports = {
  unavailable,
  failed,
  isRecord,
  num,
  text,
  resetSec,
  windowName,
  window,
  readJsonFile,
  readTextFile,
  parseJson,
  getJson,
  UsageRequestError,
  MAX_RESET_MS,
};
