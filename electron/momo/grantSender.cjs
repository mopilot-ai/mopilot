// What the Mac puts in each `host.momoGrant` (#5619): the server-signed entitlement made for that Host (shared/momoEntitlementClient.mjs), fetched with this Mac's account session and held per Host and account; the account it names is the server's user id (the token's `sub`), never an email or a name the client chose.
const { noteIgnored } = require('../ignored.cjs');

/** The account service's issuer route (web/app/api/desktop/momo-entitlement/route.ts). */
const ENTITLEMENT_PATH = '/api/desktop/momo-entitlement';

/** @param {string} message @param {object} more */
const fetchError = (message, more) => Object.assign(new Error(message), { code: 'entitlement_fetch_failed', ...more });

/**
 * One fetch of the token for `hostId`. A non-2xx answer (401, 429, 503 `unavailable` / `signing_key_invalid` / `not_configured`) rejects with its status and the server's
 * error word, and its body is never read as a token; so does an answer that is not one. No session (signed out, or a build without the account service) rejects too.
 * @param {(pathname: string, init?: RequestInit) => Promise<Response | null>} api the account's authorized call (electron/private/service/account.cjs `api`)
 * @param {string} hostId
 * @returns {Promise<{ entitlement: string, expiresAt: number }>}
 */
async function fetchEntitlement(api, hostId) {
  const r = await api(ENTITLEMENT_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hostId }),
  });
  if (!r) throw fetchError('This Mac is not signed in to MoPilot.', { status: 0 });
  if (!r.ok) {
    /** @type {string | null} */
    let word = null;
    try {
      const e = (await r.json())?.error;
      word = typeof e === 'string' ? e : null;
    } catch (error) {
      // a refusal with no JSON says only its status
      noteIgnored('read why the account service refused MoMo’s access', error);
    }
    throw fetchError(`The account service answered HTTP ${r.status}${word ? ` (${word})` : ''}.`, { status: r.status, word });
  }
  const b = await r.json();
  if (typeof b?.entitlement !== 'string' || !b.entitlement || !Number.isFinite(b?.expiresAt))
    throw fetchError('The account service did not send an entitlement.', { status: r.status });
  return { entitlement: b.entitlement, expiresAt: b.expiresAt };
}

/**
 * The params of one `host.momoGrant`: `{ account, features, entitlement? }`. A Host with no known id gets the grant alone (its Host says why it wants more); a fetch that fails
 * sends the token held for that Host (the Host judges it) or none. Tokens are kept in memory per Host and per account: another account never sends this one's.
 * @param {object} o
 * @param {(pathname: string, init?: RequestInit) => Promise<Response | null>} o.api
 * @param {() => number} [o.now]
 * @param {() => Promise<typeof import('../../shared/momoEntitlementClient.mjs')>} [o.load]
 * @returns {(hostId: string | undefined, account: string, opts?: { force?: boolean }) => Promise<{ account: string, features: string[], entitlement?: string }>}
 */
function createGrantSender({ api, now = Date.now, load = () => import('../../shared/momoEntitlementClient.mjs') }) {
  /** @type {Map<string, { grantParams: (g: { account: string, features: string[] }, o?: { force?: boolean }) => Promise<any> }>} */
  const clients = new Map();
  return async (hostId, account, opts) => {
    const grant = { account, features: ['momo'] };
    if (!hostId) return grant;
    const key = JSON.stringify([account, hostId]);
    let client = clients.get(key);
    if (!client) {
      const { createEntitlementClient } = await load();
      /** @type {{ entitlement: string, expiresAt: number } | null} */
      let held = null;
      client = createEntitlementClient({
        hostId,
        fetchEntitlement: (id) =>
          fetchEntitlement(api, id).catch((error) => {
            noteIgnored('fetch MoMo’s access for a machine', error);
            throw error;
          }),
        now,
        store: { get: () => held, set: (v) => void (held = v) },
      });
      clients.set(key, client);
    }
    return client.grantParams(grant, opts);
  };
}

module.exports = { createGrantSender, fetchEntitlement, ENTITLEMENT_PATH };
