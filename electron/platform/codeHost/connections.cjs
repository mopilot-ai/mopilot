// Connecting the code hosts MoPilot reaches with the user's own token: the kinds Settings offers (every provider with a `connection`), checking a token with its host before it is kept, and the accounts the window may see (never a token, only its last four characters).
const { listProviders } = require('./index.cjs');
const { typedHost } = require('../../../shared/typedAddress.mjs');

/**
 * @typedef {{ label: string, placeholder?: string, optional?: boolean }} Field
 * @typedef {{ host: Field | null, user: Field | null, token: Field, help: string, link: string, hostError?: string,
 *   key(host: string | null): string | null, verify(o: { host: string | null, user: string | null, token: string }): Promise<{ ok: true, name: string | null } | { ok: false, error: string }> }} Connection
 */

const MAX = 2048;
const text = (/** @type {unknown} */ v) => (typeof v === 'string' && v.trim() && v.trim().length <= MAX ? v.trim() : null);

/**
 * The code-host connections main keeps, over a token store (tokens.cjs).
 * @param {ReturnType<typeof import('./tokens.cjs').createTokenStore>} store
 * @param {() => any[]} [providers] the provider list (a test's stand-in)
 */
function createConnections(store, providers = listProviders) {
  /** The providers that connect with a token. */
  const connectable = () =>
    /** @type {{ id: string, name: string, connection: Connection }[]} */ (providers().filter((p) => p.connection && p.supported));
  return {
    /** What Settings asks for, per host kind. */
    kinds: () =>
      connectable().map(({ id, name, connection: c }) => ({
        provider: id,
        name,
        host: c.host,
        user: c.user,
        token: c.token,
        help: c.help,
        link: c.link,
      })),
    /** The connected accounts: their host kind, key, user and name, and the token's last four characters. */
    list: () => store.list().map((a) => ({ provider: a.provider, key: a.key, user: a.user, name: a.name, last4: a.token.slice(-4) })),
    /**
     * Check a token with its host, then keep it encrypted: `{ ok, key, name }` or why not.
     * @param {{ provider?: unknown, host?: unknown, user?: unknown, token?: unknown }} input
     */
    async connect(input) {
      const p = connectable().find((c) => c.id === input?.provider);
      if (!p) return { ok: /** @type {const} */ (false), error: 'Choose a code host to connect.' };
      const c = p.connection;
      const token = text(input.token);
      if (!token || /\s/.test(token)) return { ok: /** @type {const} */ (false), error: `Paste your ${c.token.label}.` };
      const host = c.host ? typedHost(text(input.host) ?? '').toLowerCase() || null : null;
      const key = c.key(host);
      if (!key) {
        const error = c.hostError ?? `Enter the ${c.host?.label ?? 'host'} as it appears in its links.`;
        return { ok: /** @type {const} */ (false), error };
      }
      const user = c.user ? text(input.user) : null;
      if (c.user && !c.user.optional && !user) return { ok: /** @type {const} */ (false), error: `Enter your ${c.user.label}.` };
      const checked = await c.verify({ host, user, token });
      if (!checked.ok) return checked;
      try {
        store.save({ provider: p.id, key, user, token, name: checked.name });
      } catch (error) {
        console.warn(`[codeHosts] the ${p.name} token couldn't be saved: ${String(error)}`);
        return {
          ok: /** @type {const} */ (false),
          error: `MoPilot couldn’t keep the ${p.name} token on this computer (the system keychain is unavailable). Try again.`,
        };
      }
      return { ok: /** @type {const} */ (true), key, name: checked.name };
    },
    /** Forget the account for `key`. @param {unknown} key */
    disconnect(key) {
      if (typeof key === 'string') store.remove(key);
      return { ok: /** @type {const} */ (true) };
    },
  };
}

module.exports = { createConnections };
