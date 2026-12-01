// What MoPilot asks opencode's own server (serve.cjs) for outside any chat: the models its connected providers offer with
// their context windows and prices (catalog.cjs), and the providers a user can connect without a terminal, by an API key
// or a browser sign-in. opencode keeps the credentials itself (its auth store); a key passes through here to its request
// and is neither stored, logged nor returned. 1.x answers `/provider` and `/auth`; 2.x answers `/api/*`, where only
// API keys are handled here (a 2.x sign-in stays in the terminal).
const { OpencodeServe } = require('./serve.cjs');
const { FREE_PROVIDER, isFree, modelsFromProviders, modelsFromApi } = require('./catalog.cjs');

const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
/** A provider id as opencode spells one: it goes into a request path. */
const PROVIDER_ID = /^[\w.@-]{1,100}$/;

/** @param {unknown} v @returns {v is Record<string, any>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * @typedef {{ index: number, kind: 'key' | 'browser', label: string }} ConnectMethod
 * @typedef {{ id: string, name: string, connected: boolean, methods: ConnectMethod[], models: number, builtin: boolean, removable: boolean, popular: number | null }} ProviderRow
 */

class OpencodeService {
  /** @param {{ serve: InstanceType<typeof OpencodeServe>, open?: (url: string) => Promise<unknown> | unknown, popular?: string[] }} o */
  constructor(o) {
    this.serve = o.serve;
    /** provider ids the dialog lists first, in order (the harness's quirks name them) */
    this.popular = o.popular ?? [];
    this.open = o.open ?? (() => Promise.reject(new Error('No way to open a link')));
    /** @type {Promise<'v1' | 'v2'> | null} */
    this.generation = null;
  }

  /** Where a provider stands in the popular list, or null. @param {string} id */
  rankOf(id) {
    const at = this.popular.indexOf(id);
    return at < 0 ? null : at;
  }

  /** Which API the running server speaks, by its version. */
  api() {
    this.generation ??= this.serve.request('GET', '/global/health').then(
      ({ body }) => (Number(/^(\d+)\./.exec(String(body?.version ?? ''))?.[1] ?? 1) >= 2 ? 'v2' : 'v1'),
      (error) => {
        this.generation = null;
        throw error;
      },
    );
    return this.generation;
  }

  stop() {
    this.generation = null;
    this.serve.stop();
  }

  /** The models of the connected providers: [] when opencode answers nothing usable. */
  async catalog() {
    const v2 = (await this.api()) === 'v2';
    const { status, body } = await this.serve.request('GET', v2 ? '/api/model' : '/provider');
    if (status !== 200) throw new Error(`opencode listed no models (${status})`);
    return v2 ? modelsFromApi(body) : modelsFromProviders(body);
  }

  /**
   * Every provider opencode knows, by name, each with a way to connect (a sign-in, else a key).
   * @returns {Promise<ProviderRow[]>}
   */
  async providers() {
    const v2 = (await this.api()) === 'v2';
    /** @type {ProviderRow[]} */
    let rows;
    if (v2) {
      const { status, body } = await this.serve.request('GET', '/api/integration');
      if (status !== 200) throw new Error(`opencode listed no providers (${status})`);
      rows = (isRecord(body) && Array.isArray(body.data) ? body.data : []).flatMap((p) => {
        if (!isRecord(p) || typeof p.id !== 'string') return [];
        const methods = (Array.isArray(p.methods) ? p.methods : []).flatMap((m, index) =>
          isRecord(m) && m.type === 'key' ? [{ index, kind: /** @type {const} */ ('key'), label: 'API key' }] : [],
        );
        const connected = Array.isArray(p.connections) && p.connections.length > 0;
        const name = typeof p.name === 'string' && p.name ? p.name : p.id;
        // a 2.x credential is removed in the terminal
        return methods.length
          ? [
              {
                id: p.id,
                name,
                connected,
                methods,
                models: 0,
                builtin: p.id === FREE_PROVIDER,
                removable: false,
                popular: this.rankOf(p.id),
              },
            ]
          : [];
      });
    } else {
      const [all, auth] = await Promise.all([this.serve.request('GET', '/provider'), this.serve.request('GET', '/provider/auth')]);
      if (all.status !== 200 || auth.status !== 200) throw new Error(`opencode listed no providers (${all.status}/${auth.status})`);
      const known = isRecord(all.body) && Array.isArray(all.body.all) ? all.body.all : [];
      const connected = new Set(isRecord(all.body) && Array.isArray(all.body.connected) ? all.body.connected : []);
      // /provider/auth names only the providers a plugin signs in (a handful); every other provider in the catalog takes a key
      const authOf = isRecord(auth.body) ? auth.body : {};
      /** @type {Map<string, { name: string, models: number }>} */
      const catalog = new Map();
      for (const p of known) {
        if (!isRecord(p) || typeof p.id !== 'string') continue;
        const models = isRecord(p.models) ? Object.values(p.models) : [];
        const free = models.filter(
          (m) => isRecord(m) && isFree(p.id, isRecord(m.cost) && typeof m.cost.input === 'number' ? m.cost.input : null),
        );
        catalog.set(p.id, {
          name: typeof p.name === 'string' && p.name ? p.name : p.id,
          models: p.id === FREE_PROVIDER ? free.length : models.length,
        });
      }
      rows = [...new Set([...catalog.keys(), ...Object.keys(authOf)])].map((id) => {
        const list = authOf[id];
        const listed = (Array.isArray(list) ? list : []).flatMap((m, index) =>
          isRecord(m) && (m.type === 'api' || m.type === 'oauth')
            ? [
                {
                  index,
                  kind: m.type === 'api' ? /** @type {const} */ ('key') : /** @type {const} */ ('browser'),
                  label: typeof m.label === 'string' ? m.label : m.type,
                },
              ]
            : [],
        );
        const methods = listed.length ? listed : [{ index: 0, kind: /** @type {const} */ ('key'), label: 'API key' }];
        const own = catalog.get(id);
        return {
          id,
          name: own?.name ?? id,
          connected: connected.has(id),
          methods,
          models: own?.models ?? 0,
          builtin: id === FREE_PROVIDER,
          removable: id !== FREE_PROVIDER,
          popular: this.rankOf(id),
        };
      });
    }
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Connects a provider with an API key.
   * @param {string} provider @param {string} key
   */
  async setKey(provider, key) {
    if (!PROVIDER_ID.test(provider)) throw new Error('Not a provider');
    if (typeof key !== 'string' || !key.trim()) throw new Error('Enter a key');
    const v2 = (await this.api()) === 'v2';
    const { status } = v2
      ? await this.serve.request('POST', `/api/integration/${encodeURIComponent(provider)}/connect/key`, { key: key.trim() })
      : await this.serve.request('PUT', `/auth/${encodeURIComponent(provider)}`, { type: 'api', key: key.trim() });
    if (status < 200 || status >= 300) throw new Error(`opencode did not accept the key (${status})`);
  }

  /**
   * Disconnects a provider (1.x; a 2.x credential is removed in the terminal).
   * @param {string} provider
   */
  async disconnect(provider) {
    if (!PROVIDER_ID.test(provider)) throw new Error('Not a provider');
    if ((await this.api()) === 'v2') throw new Error('Disconnect this provider from the terminal');
    const { status } = await this.serve.request('DELETE', `/auth/${encodeURIComponent(provider)}`);
    if (status < 200 || status >= 300) throw new Error(`opencode did not disconnect it (${status})`);
  }

  /**
   * Starts a browser sign-in: opens the page it names. `code`: the user copies a code back; `auto`: opencode finishes it.
   * @param {string} provider @param {number} method
   * @returns {Promise<{ mode: 'code' | 'auto', instructions: string | null }>}
   */
  async signIn(provider, method) {
    if (!PROVIDER_ID.test(provider) || !Number.isInteger(method) || method < 0) throw new Error('Not a sign-in');
    if ((await this.api()) === 'v2') throw new Error('Sign in from the terminal');
    const { status, body } = await this.serve.request('POST', `/provider/${encodeURIComponent(provider)}/oauth/authorize`, { method });
    const url = isRecord(body) && typeof body.url === 'string' ? body.url : '';
    // a page only: whatever the server's answer names, a link of another kind is never opened
    if (status !== 200 || !/^https?:\/\//i.test(url)) throw new Error('opencode did not start the sign-in');
    await this.open(url);
    return {
      mode: body.method === 'code' ? 'code' : 'auto',
      instructions: typeof body.instructions === 'string' ? body.instructions : null,
    };
  }

  /**
   * Finishes a browser sign-in: waits for the browser (`auto`), or hands over the code the user copied.
   * @param {string} provider @param {number} method @param {string | null} code
   */
  async finishSignIn(provider, method, code) {
    if (!PROVIDER_ID.test(provider) || !Number.isInteger(method) || method < 0) throw new Error('Not a sign-in');
    const { status } = await this.serve.request(
      'POST',
      `/provider/${encodeURIComponent(provider)}/oauth/callback`,
      { method, ...(code ? { code } : {}) },
      SIGN_IN_TIMEOUT_MS,
    );
    if (status < 200 || status >= 300) throw new Error(`The sign-in did not finish (${status})`);
  }
}

module.exports = { OpencodeService, OpencodeServe };
