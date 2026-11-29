// Bounded HTTPS calls for the code hosts MoPilot reaches with the user's own token: JSON in and out, a time limit per call, and a failure that carries the host's status and words, never the token.
const { parseJson } = require('../../../shared/jsonRecord.mjs');

const MAX_MESSAGE = 400;
const REST_MS = 30_000;

/**
 * @typedef {(url: string, init: { method: string, headers: Record<string, string>, body?: string, signal: AbortSignal }) =>
 *   Promise<{ ok: boolean, status: number, text(): Promise<string> }>} Fetch
 */

/** The fetch every call goes through: the platform's, or a test's. */
let send = /** @type {Fetch} */ (/** @type {unknown} */ (globalThis.fetch));
/** Use `f` for every call (a test's fake); returns the one it replaced. @param {Fetch} f */
function setFetch(f) {
  const before = send;
  send = f;
  return before;
}

/** A call the host answered with an error status, or did not answer (`status` 0). */
class HostError extends Error {
  /** @param {number} status @param {string} said what the host said, cut short */
  constructor(status, said) {
    super(said);
    this.status = status;
    this.said = said;
  }
}

/** What a thrown value says, cut short. */
const messageOf = (/** @type {any} */ error) => String(error instanceof Error ? error.message : error).slice(0, MAX_MESSAGE);

/** The words of an error body: the host's own message field when it has one, else the text. */
function wordsOf(/** @type {string} */ text) {
  const parsed = parseJson(text);
  const body = /** @type {any} */ (parsed.ok ? parsed.value : null);
  const m = body?.error?.message ?? body?.message ?? body?.errors?.[0]?.message ?? body?.error;
  return typeof m === 'string' && m.trim() ? m.trim().slice(0, MAX_MESSAGE) : text.trim().slice(0, MAX_MESSAGE);
}

/**
 * One call: the parsed JSON answer (null for an empty one), or a HostError. Never retried.
 * @param {string} url
 * @param {{ method?: string, headers?: Record<string, string>, body?: unknown, timeout?: number }} [o]
 * @returns {Promise<any>}
 */
async function request(url, { method = 'GET', headers = {}, body, timeout = REST_MS } = {}) {
  let r;
  try {
    r = await send(url, {
      method,
      headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(timeout),
    });
  } catch (error) {
    throw new HostError(0, messageOf(error));
  }
  let text;
  try {
    text = await r.text();
  } catch (error) {
    // a body cut off on the way is no answer: an error status keeps its own, a success is not taken for an empty one
    throw r.ok ? new HostError(0, messageOf(error)) : new HostError(r.status, `HTTP ${r.status}`);
  }
  if (!r.ok) throw new HostError(r.status, wordsOf(text) || `HTTP ${r.status}`);
  if (!text.trim()) return null;
  const parsed = parseJson(text);
  if (!parsed.ok) throw new HostError(r.status, 'The answer was not JSON.');
  return parsed.value;
}

module.exports = { request, setFetch, HostError, wordsOf, REST_MS };
