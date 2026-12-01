// A provider's logo for Settings' provider lists: the SVG models.dev (opencode's own catalog source) keeps for the provider id,
// fetched here in the main process (the window's CSP names no logo host), checked and kept for the run, and handed to the window
// as a data URL for an <img> (an SVG drawn that way runs no script). Anything but a small SVG answer, or no network, is null:
// the window draws a monogram instead, and a failed ask is made again after a while, not on every render.
const LOGO_URL = 'https://models.dev/logos/';
const MAX_BYTES = 64 * 1024;
const TIMEOUT_MS = 8_000;
const RETRY_MS = 10 * 60_000;
/** A provider id as the catalog spells one: it goes into a URL path. */
const PROVIDER_ID = /^[\w.@-]{1,100}$/;

/**
 * @param {{ fetch?: typeof globalThis.fetch, now?: () => number }} [o]
 */
function providerLogos(o = {}) {
  const doFetch = o.fetch ?? globalThis.fetch;
  const now = o.now ?? Date.now;
  /** @type {Map<string, { at: number, url: string | null }>} */
  const seen = new Map();
  /** @type {Map<string, Promise<string | null>>} */
  const asking = new Map();

  /** @param {string} id @returns {Promise<string | null>} */
  async function load(id) {
    try {
      const res = await doFetch(`${LOGO_URL}${encodeURIComponent(id)}.svg`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      const type = res.headers.get('content-type') ?? '';
      if (!res.ok || !/svg/i.test(type)) return null;
      const body = Buffer.from(await res.arrayBuffer());
      if (!body.length || body.length > MAX_BYTES || !body.toString('utf8', 0, 512).includes('<svg')) return null;
      return `data:image/svg+xml;base64,${body.toString('base64')}`;
    } catch {
      // offline, refused or slow: no logo for now
      return null;
    }
  }

  return {
    /** @param {unknown} provider @returns {Promise<string | null>} */
    async logo(provider) {
      if (typeof provider !== 'string' || !PROVIDER_ID.test(provider)) return null;
      const have = seen.get(provider);
      if (have && (have.url || now() - have.at < RETRY_MS)) return have.url;
      let pending = asking.get(provider);
      if (!pending) {
        pending = load(provider)
          .then((url) => (seen.set(provider, { at: now(), url }), url))
          .finally(() => asking.delete(provider));
        asking.set(provider, pending);
      }
      return pending;
    },
  };
}

module.exports = { providerLogos, LOGO_URL };
