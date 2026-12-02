// opencode 2.x's side of MoPilot's provider service (index.cjs): the server answers `/api/*` (its health route is a web page, its
// version is `GET /api/info`), lists its catalog a moment after it starts (empty at first, full about a second later), keeps each
// connection as a credential, and signs in through an attempt that the browser finishes or a pasted code completes.
const { FREE_PROVIDER, isFree, modelsFromApi } = require('./catalog.cjs');
const { noteIgnored } = require('../../ignored.cjs');

/** How long and how often an empty catalog is read again while a fresh server fills it (about a second in practice). */
const WARM_TRIES = 20;
const WARM_MS = 500;
const POLL_MS = 1500;

/** @param {unknown} v @returns {v is Record<string, any>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const dataOf = (/** @type {unknown} */ body) => (isRecord(body) && Array.isArray(body.data) ? body.data : []);

/**
 * The major version of a server that does not answer `/global/health` with JSON: 2.x says it at `GET /api/info`.
 * @param {{ request: (m: string, p: string) => Promise<{ status: number, body: any }> }} serve
 * @returns {Promise<number | null>}
 */
async function infoMajor(serve) {
  try {
    const { body } = await serve.request('GET', '/api/info');
    const major = /^(\d+)\./.exec(String(isRecord(body) ? (body.version ?? '') : ''));
    return major ? Number(major[1]) : null;
  } catch (error) {
    // a server that cannot say its version is taken for 1.x, as one that gives none is
    noteIgnored('read the opencode version', error);
    return null;
  }
}

/**
 * Reads a list until it has something: a 2.x server that has just started answers an empty catalog for a moment.
 * @param {() => Promise<{ status: number, body: any }>} read @param {(ms: number) => Promise<void>} sleep @param {string} what
 */
async function filled(read, sleep, what) {
  /** @type {unknown} */
  let body = null;
  for (let i = 0; i <= WARM_TRIES; i++) {
    const answer = await read();
    if (answer.status !== 200) throw new Error(`opencode listed no ${what} (${answer.status})`);
    body = answer.body;
    if (dataOf(body).length) break;
    if (i < WARM_TRIES) await sleep(WARM_MS);
  }
  return body;
}

/** The models of the enabled providers. @param {any} serve @param {(ms: number) => Promise<void>} sleep */
async function catalogV2(serve, sleep) {
  return modelsFromApi(await filled(() => serve.request('GET', '/api/model'), sleep, 'models'));
}

/**
 * The connection rows of 2.x: its integrations with how each is connected (a credential of a kind, or the environment).
 * @param {any} serve @param {(ms: number) => Promise<void>} sleep @param {(id: string) => number | null} rankOf
 */
async function providersV2(serve, sleep, rankOf) {
  const list = await filled(() => serve.request('GET', '/api/integration'), sleep, 'providers');
  // the models after the integrations: the catalog fills them together, so one read finds what is enabled
  const listed = await serve.request('GET', '/api/model');
  const models = listed.status === 200 ? modelsFromApi(listed.body) : [];
  /** @type {Map<string, number>} */
  const counted = new Map();
  for (const m of models)
    if (m.providerId !== FREE_PROVIDER || isFree(m.providerId, m.inputPrice))
      counted.set(m.providerId, (counted.get(m.providerId) ?? 0) + 1);
  return dataOf(list).flatMap((p) => {
    if (!isRecord(p) || typeof p.id !== 'string') return [];
    /** @type {{ index: number, kind: 'key' | 'browser', label: string }[]} */
    const methods = [];
    (Array.isArray(p.methods) ? p.methods : []).forEach((/** @type {any} */ m, /** @type {number} */ index) => {
      if (!isRecord(m)) return;
      const label = typeof m.label === 'string' ? m.label : '';
      if (m.type === 'key') methods.push({ index, kind: 'key', label: label || 'API key' });
      else if (m.type === 'oauth') methods.push({ index, kind: 'browser', label: label || 'Sign in' });
    });
    if (!methods.length) return [];
    const connections = (Array.isArray(p.connections) ? p.connections : []).filter(isRecord);
    const credential = connections.find((c) => c.type === 'credential');
    /** @type {'key' | 'browser' | 'other' | null} */
    const via = !connections.length ? null : credential ? (credential.method === 'key' ? 'key' : 'browser') : 'other';
    return [
      {
        id: p.id,
        name: typeof p.name === 'string' && p.name ? p.name : p.id,
        connected: connections.length > 0,
        methods,
        models: counted.get(p.id) ?? 0,
        builtin: p.id === FREE_PROVIDER,
        // a credential can be removed; a key from the environment stays
        removable: p.id !== FREE_PROVIDER && !!credential,
        popular: rankOf(p.id),
        via,
        last4: null,
      },
    ];
  });
}

/** Removes every credential an integration holds. @param {any} serve @param {string} provider */
async function disconnectV2(serve, provider) {
  const { status, body } = await serve.request('GET', `/api/integration/${encodeURIComponent(provider)}`);
  const held = isRecord(body) && isRecord(body.data) && Array.isArray(body.data.connections) ? body.data.connections : [];
  const ids = held.filter((c) => isRecord(c) && c.type === 'credential' && typeof c.id === 'string').map((c) => c.id);
  if (status !== 200 || !ids.length) throw new Error('opencode holds no credential for it');
  for (const id of ids) {
    const gone = await serve.request('DELETE', `/api/credential/${encodeURIComponent(id)}`);
    if (gone.status < 200 || gone.status >= 300) throw new Error(`opencode did not disconnect it (${gone.status})`);
  }
}

/**
 * Starts a browser sign-in: the attempt's page and how it ends (`auto`: the browser; `code`: a pasted code).
 * @param {any} serve @param {string} provider @param {number} method
 * @returns {Promise<{ attempt: string, url: string, mode: 'code' | 'auto', instructions: string | null }>}
 */
async function beginSignInV2(serve, provider, method) {
  const found = await serve.request('GET', `/api/integration/${encodeURIComponent(provider)}`);
  const methods =
    isRecord(found.body) && isRecord(found.body.data) && Array.isArray(found.body.data.methods) ? found.body.data.methods : [];
  const chosen = methods[method];
  if (found.status !== 200 || !isRecord(chosen) || chosen.type !== 'oauth' || typeof chosen.id !== 'string')
    throw new Error('Not a sign-in');
  const { status, body } = await serve.request('POST', `/api/integration/${encodeURIComponent(provider)}/connect/oauth`, {
    methodID: chosen.id,
  });
  const attempt = isRecord(body) && isRecord(body.data) ? body.data : {};
  if (status !== 200 || typeof attempt.attemptID !== 'string' || typeof attempt.url !== 'string')
    throw new Error('opencode did not start the sign-in');
  return {
    attempt: attempt.attemptID,
    url: attempt.url,
    mode: attempt.mode === 'code' ? 'code' : 'auto',
    instructions: typeof attempt.instructions === 'string' ? attempt.instructions : null,
  };
}

/**
 * Finishes a sign-in: hands over the pasted code, or waits until the attempt is complete.
 * @param {any} serve @param {(ms: number) => Promise<void>} sleep @param {string} provider @param {string} attempt @param {string | null} code @param {number} timeoutMs
 */
async function finishSignInV2(serve, sleep, provider, attempt, code, timeoutMs) {
  const base = `/api/integration/${encodeURIComponent(provider)}/connect/oauth/${encodeURIComponent(attempt)}`;
  if (code) {
    const { status } = await serve.request('POST', `${base}/complete`, { code });
    if (status < 200 || status >= 300) throw new Error(`The sign-in did not finish (${status})`);
    return;
  }
  for (let waited = 0; waited < timeoutMs; waited += POLL_MS) {
    const { status, body } = await serve.request('GET', base);
    if (status !== 200) throw new Error(`The sign-in did not finish (${status})`);
    const state = isRecord(body) && isRecord(body.data) ? body.data.status : null;
    if (state === 'complete') return;
    if (state !== 'pending') throw new Error('The sign-in did not finish');
    await sleep(POLL_MS);
  }
  throw new Error('The sign-in did not finish in time');
}

module.exports = { infoMajor, catalogV2, providersV2, disconnectV2, beginSignInV2, finishSignInV2, WARM_TRIES };
