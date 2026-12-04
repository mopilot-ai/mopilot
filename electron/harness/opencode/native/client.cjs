// The client of one `opencode serve` (2.x), over the operations generated from its OpenAPI document (operations.gen.cjs):
// JSON requests carrying the run's password, errors as the server words them, and a check that a server still has every
// operation MoPilot calls (its API is versioned only by the binary).
const { OPERATIONS } = require('./operations.gen.cjs');

const REQUEST_TIMEOUT_MS = 30_000;

class OpencodeError extends Error {
  /** @param {string} message @param {number} status @param {string | null} tag the server's error name */
  constructor(message, status, tag) {
    super(message);
    this.name = 'OpencodeError';
    this.status = status;
    this.tag = tag;
  }
}

/**
 * @typedef {{ path?: Record<string, string>, query?: Record<string, string | number | boolean | null | undefined>,
 *   directory?: string, body?: unknown, timeoutMs?: number }} CallOptions
 */

/** An operation's address: its path filled in, then its query (`directory` is the project a route reads). */
function urlOf(/** @type {string} */ origin, /** @type {string} */ template, /** @type {CallOptions} */ o) {
  const path = template.replace(/\{(\w+)\}/g, (_, key) => {
    const value = o.path?.[key];
    if (!value) throw new Error(`opencode ${template} needs ${key}`);
    return encodeURIComponent(value);
  });
  const query = new URLSearchParams();
  if (o.directory) query.set('location[directory]', o.directory);
  for (const [key, value] of Object.entries(o.query ?? {})) if (value !== undefined && value !== null) query.set(key, String(value));
  const text = query.toString();
  return `${origin}${path}${text ? `?${text}` : ''}`;
}

/** An answer's body: null when empty, undefined when it is not JSON. @param {string} text */
function parsed(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** @param {{ origin: string, authorization: string, fetch?: typeof globalThis.fetch }} server */
function createClient({ origin, authorization, fetch = globalThis.fetch }) {
  /**
   * @param {keyof typeof OPERATIONS} name @param {CallOptions} [o]
   * @returns {Promise<any>} the answer's body (null for an empty one)
   */
  async function call(name, o = {}) {
    const op = OPERATIONS[name];
    const res = await fetch(urlOf(origin, op.path, o), {
      method: op.method,
      headers: { authorization, accept: 'application/json', ...(o.body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: o.body === undefined ? undefined : JSON.stringify(o.body),
      signal: AbortSignal.timeout(o.timeoutMs ?? REQUEST_TIMEOUT_MS),
    });
    const body = parsed(await res.text());
    // every operation answers JSON or nothing: anything else (a cut-off body, a web page) is not an answer
    if (res.ok && body !== undefined) return body;
    const said = typeof body === 'object' && body ? body : {};
    const message =
      typeof said.message === 'string' && said.message
        ? said.message
        : `opencode answered ${res.status}${res.ok ? ' with something unreadable' : ''} to ${name}`;
    throw new OpencodeError(message, res.status, typeof said._tag === 'string' ? said._tag : null);
  }

  /** The operations a server's own document lacks, by name ([] when it has every one MoPilot calls). */
  async function missing() {
    const res = await fetch(`${origin}/openapi.json`, { headers: { authorization }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!res.ok) throw new OpencodeError(`opencode gave no API document (${res.status})`, res.status, null);
    const spec = /** @type {any} */ (parsed(await res.text()));
    return Object.entries(OPERATIONS)
      .filter(([, op]) => !spec?.paths?.[op.path]?.[op.method.toLowerCase()])
      .map(([name]) => name);
  }

  return { origin, authorization, fetch, call, missing };
}

/** @typedef {ReturnType<typeof createClient>} OpencodeClient */

module.exports = { createClient, OpencodeError, urlOf, REQUEST_TIMEOUT_MS };
