// MCP Apps (protocol 2026-01-26): which tools have a page, what the page is allowed to load, the limits, and which saved card belongs to a tool row.

export const UI_EXTENSION = 'io.modelcontextprotocol/ui';
export const UI_MIME = 'text/html;profile=mcp-app';
export const PROTOCOL_VERSION = '2026-01-26';

export const LIMITS = Object.freeze({
  html: 3 * 1024 * 1024,
  result: 1024 * 1024,
  cardsPerChat: 100,
  chatBytes: 30 * 1024 * 1024,
  resourceRead: 5 * 1024 * 1024,
  message: 4000,
  domains: 32,
  uri: 2048,
});

/** The client capability that says MoPilot draws these pages. */
export const uiCapability = () => ({ extensions: { [UI_EXTENSION]: { mimeTypes: [UI_MIME] } } });

const record = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);

/** The `ui://` resource a tool's `_meta` names, or null. */
export function resourceUriOf(meta) {
  const uri = record(record(meta)?.ui)?.resourceUri ?? record(meta)?.['ui/resourceUri'];
  return typeof uri === 'string' && uri.startsWith('ui://') && uri.length <= LIMITS.uri ? uri : null;
}

/** Who may call the tool: the model, the page, or both (the default). */
export function visibilityOf(meta) {
  const list = record(record(meta)?.ui)?.visibility;
  return Array.isArray(list) ? list.filter((v) => v === 'model' || v === 'app') : ['model', 'app'];
}

/** A tool meant only for its page: the model is never offered it. */
export const isAppOnly = (meta) => !visibilityOf(meta).includes('model');

// a public host name with a dot, optionally one leading "*." and a port: no address by number, no loopback, nothing that could end a directive
const DOMAIN = /^(https|wss):\/\/(\*\.)?((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9])(:\d{1,5})?$/i;

/** The domains of one CSP list that may be named: at most 32. */
export function domainsOf(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const raw of list) {
    if (typeof raw !== 'string') continue;
    const value = raw.endsWith('/') ? raw.slice(0, -1) : raw;
    const host = DOMAIN.exec(value)?.[3];
    if (!host || /(^|\.)(localhost|local|internal|localdomain)$/i.test(host)) continue;
    out.push(value);
    if (out.length === LIMITS.domains) break;
  }
  return out;
}

/** The Content-Security-Policy of one page, from its resource's `_meta`. Nothing is allowed that the server did not declare. */
export function cspOf(meta) {
  const csp = record(record(record(meta)?.ui)?.csp);
  const resource = domainsOf(csp?.resourceDomains);
  const list = (name, ...own) => [...own, ...resource].join(' ');
  const or = (domains) => domains.join(' ') || "'none'";
  return [
    "default-src 'none'",
    `script-src ${list('script', "'unsafe-inline'")}`,
    `style-src ${list('style', "'unsafe-inline'")}`,
    `img-src ${list('img', 'data:', 'blob:')}`,
    `media-src ${list('media', 'data:', 'blob:')}`,
    `font-src ${list('font', 'data:')}`,
    `connect-src ${or(domainsOf(csp?.connectDomains))}`,
    `frame-src ${or(domainsOf(csp?.frameDomains))}`,
    `base-uri ${or(domainsOf(csp?.baseUriDomains))}`,
    "object-src 'none'",
    "form-action 'none'",
    "webrtc 'block'",
    'sandbox allow-scripts allow-forms',
  ].join('; ');
}

const isUiMime = (mime) => typeof mime === 'string' && mime.replace(/\s/g, '').toLowerCase() === UI_MIME;

function decoded(blob) {
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(blob), (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

const bytesOf = (text) => new TextEncoder().encode(text).length;

/**
 * The page a `resources/read` answered with: the HTML, its policy and whether it asks for a border. Null when it is not a
 * page (another type, no text, too large).
 */
export function pageOf(contents, uri) {
  if (!Array.isArray(contents)) return null;
  const found = contents.find((c) => record(c) && isUiMime(c.mimeType) && (c.uri === undefined || c.uri === uri));
  if (!found) return null;
  const html = typeof found.text === 'string' ? found.text : typeof found.blob === 'string' ? decoded(found.blob) : null;
  if (!html || bytesOf(html) > LIMITS.html) return null;
  const border = record(record(found._meta)?.ui)?.prefersBorder;
  return { html, csp: cspOf(found._meta), border: border !== false };
}

/** A tool's answer as a `CallToolResult`: a bare string becomes one text block. */
export function resultOf(value) {
  const v = record(value);
  const content = typeof value === 'string' ? value : v?.content;
  const out = {
    content: Array.isArray(content) ? content : typeof content === 'string' ? [{ type: 'text', text: content }] : [],
  };
  if (record(v?.structuredContent)) out.structuredContent = v.structuredContent;
  if (record(v?._meta)) out._meta = v._meta;
  if (v?.isError === true) out.isError = true;
  return out;
}

/** JSON with its keys in order, so that the same arguments read the same after a reload. */
export function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const v = record(value);
  if (!v) return JSON.stringify(value) ?? 'null';
  return `{${Object.keys(v)
    .filter((k) => v[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`)
    .join(',')}}`;
}

/** What tells two calls apart besides their ids: the tool and its arguments. */
export const callSig = (item) => `${String(item?.tool)}\n${stableJson(item?.arguments ?? {})}`;

/**
 * The saved card of one tool row, or null. The same turn and call id first; a reload that names its turns anew finds the
 * card by call id, tool and arguments, but only when exactly one fits and its turn is none of the chat's: an agent that
 * reuses call ids must not draw an earlier turn's card under a later row.
 */
export function cardFor(cards, turnId, item, turns) {
  if (!cards?.length || !item?.id || !succeeded(item)) return null;
  const sig = callSig(item);
  const fits = cards.filter((c) => c.callId === item.id && c.sig === sig);
  const own = fits.find((c) => c.turnId === turnId);
  if (own) return own;
  return fits.length === 1 && !turns?.has(fits[0].turnId) ? fits[0] : null;
}

/** Every string inside an item's answer, joined: where the text a gateway call returned is looked for. */
export function answerStrings(item) {
  const out = [];
  const walk = (v, depth) => {
    if (depth > 8) return;
    if (typeof v === 'string') out.push(v);
    else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x, depth + 1);
  };
  walk([item?.result, item?.contentItems, item?.output, item?.content], 0);
  return out.join('\n');
}

/** A tool call that ended well. */
export const succeeded = (item) =>
  !!item && item.status === 'completed' && !item.error && item.success !== false && item.result?.isError !== true;
