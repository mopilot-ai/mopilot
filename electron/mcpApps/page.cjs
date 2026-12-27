// The scheme a card's page is served from, mopilot-app://<token>/: one saved page per token, under its policy as a header, and the frame it sits in can go nowhere else.
const crypto = require('node:crypto');
const { SCROLLS_ITSELF } = require('../../shared/framePage.mjs');

const SCHEME = 'mopilot-app';
const PREFIX = `${SCHEME}:`;
const MAX_MOUNTED = 32;

// what its policy and sandbox leave to a page, taken away before any of its scripts: a peer connection, and scrolling the chat around it
const GUARD = `<script>{for (const k of ["RTCPeerConnection", "webkitRTCPeerConnection"]) Object.defineProperty(window, k, { value: undefined }); ${SCROLLS_ITSELF}}</script>`;

/** The guard goes in after a doctype, which has to stay first. */
function guarded(/** @type {string} */ html) {
  const at = /^\s*<!doctype[^>]*>/i.exec(html)?.[0].length ?? 0;
  return html.slice(0, at) + GUARD + html.slice(at);
}

class Pages {
  constructor({ max = MAX_MOUNTED } = {}) {
    this.max = max;
    /** @type {Map<string, { html: string, csp: string, owner: number }>} oldest first */
    this.mounted = new Map();
    /** @type {((owner: number) => void) | null} told when a window's pages go */
    this.onRelease = null;
  }

  /** @returns {string} the address the frame loads */
  mount(/** @type {string} */ html, /** @type {string} */ csp, /** @type {number} */ owner) {
    const token = crypto.randomBytes(16).toString('hex');
    this.mounted.set(token, { html: guarded(html), csp, owner });
    if (this.mounted.size > this.max) this.mounted.delete(/** @type {string} */ (this.mounted.keys().next().value));
    return `${PREFIX}//${token}/`;
  }

  release(/** @type {unknown} */ url) {
    if (typeof url === 'string' && url.startsWith(`${PREFIX}//`)) this.mounted.delete(url.slice(PREFIX.length + 2).split('/')[0]);
  }

  /** A window closed or loaded again: its cards' pages go. */
  releaseOwner(/** @type {number} */ owner) {
    for (const [token, page] of this.mounted) if (page.owner === owner) this.mounted.delete(token);
    this.onRelease?.(owner);
  }

  handle(/** @type {{ url: string, method: string }} */ request) {
    const url = new URL(request.url);
    const page = request.method === 'GET' && url.pathname === '/' && !url.search ? this.mounted.get(url.hostname) : undefined;
    if (!page) return new Response('Not found', { status: 404 });
    return new Response(page.html, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': page.csp,
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        'x-content-type-options': 'nosniff',
        'x-dns-prefetch-control': 'off',
      },
    });
  }
}

/** The app's one set of mounted pages: the protocol handler serves them and the cards mount them. */
const pages = new Pages();

const isCard = (/** @type {unknown} */ url) => typeof url === 'string' && url.startsWith(PREFIX);

/**
 * A card's frame stays on its page: its own navigation is stopped, while a frame the page holds (a declared domain) loads.
 * @param {{ on: (name: any, fn: (...args: any[]) => void) => unknown, id: number }} contents
 */
function keepInPlace(contents) {
  contents.on('will-frame-navigate', (/** @type {any} */ event) => {
    if (isCard(event.frame?.url)) event.preventDefault();
  });
  contents.on('did-start-navigation', (/** @type {any} */ event) => {
    if (event.isMainFrame && !event.isSameDocument) pages.releaseOwner(contents.id);
  });
  contents.on('render-process-gone', () => pages.releaseOwner(contents.id));
  contents.on('destroyed', () => pages.releaseOwner(contents.id));
}

/** Electron asks about a permission with the origin or address of who wants it: a card's page gets none. */
const fromCard = (/** @type {unknown} */ origin, /** @type {{ requestingUrl?: string } | undefined} */ details) =>
  isCard(origin) || isCard(details?.requestingUrl);

module.exports = { Pages, pages, keepInPlace, fromCard, isCard, guarded, SCHEME };
