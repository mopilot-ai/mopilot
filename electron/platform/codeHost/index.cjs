// Code-host provider selection: discover providers/<name>.cjs, pick one from a folder's origin or a link's host, and answer a recognized but unsupported host by name.
const fs = require('node:fs');
const path = require('node:path');

/** @typedef {import('../prCreate.cjs').Run} Run */

/**
 * Every pull request and issue operation a full provider implements (docs/code-hosts.md). A provider file that declares
 * none of them is detection-only: its remotes are recognized and answered as unsupported, never sent to another host.
 */
const OPERATIONS = /** @type {const} */ ([
  'readPullRequest',
  'readStackParents',
  'draftPullRequest',
  'createPullRequest',
  'mergePullRequest',
  'createStacker',
  'findStartSource',
  'fetchPullRequest',
  'fetchIssue',
]);
const PROVIDERS_DIR = path.join(__dirname, 'providers');
const GIT_MS = 10_000;

/**
 * The providers in `dir`, in file-name order, each checked: an id, a name, a host predicate, and all operations or none.
 * Exactly one full provider is the `fallback` for a host no provider claims.
 * @param {string} [dir]
 */
function listProviders(dir = PROVIDERS_DIR) {
  const out = [];
  for (const file of fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.cjs'))
    .sort()) {
    const p = require(path.join(dir, file));
    const has = OPERATIONS.filter((op) => typeof p[op] === 'function');
    if (typeof p.id !== 'string' || !p.id || typeof p.name !== 'string' || !p.name || typeof p.matchHost !== 'function')
      throw new Error(`codeHost/providers/${file} needs an id, a name and matchHost(host)`);
    if (has.length !== 0 && has.length !== OPERATIONS.length)
      throw new Error(
        `codeHost/providers/${file} implements some operations but not ${OPERATIONS.filter((op) => !has.includes(op)).join(', ')}`,
      );
    if (p.fallback && has.length === 0) throw new Error(`codeHost/providers/${file} is the fallback but implements no operations`);
    out.push({ ...p, supported: has.length > 0 });
  }
  if (new Set(out.map((p) => p.id)).size !== out.length) throw new Error('Two code-host providers share an id');
  if (out.filter((p) => p.fallback).length !== 1) throw new Error('Exactly one code-host provider must be the fallback');
  return out;
}

/** @type {ReturnType<typeof listProviders> | null} */
let cached = null;
const providers = () => (cached ??= listProviders());

/**
 * The host name of a git remote (https, ssh or scp-like `user@host:path`), lowercased; null when it names none.
 * @param {unknown} remote
 */
function remoteHost(remote) {
  if (typeof remote !== 'string') return null;
  const text = remote.trim();
  const scp = /^(?:[\w.-]+@)?([\w.-]+\.[\w-]+):(?!\/\/)/.exec(text);
  if (scp) return scp[1].toLowerCase();
  try {
    const url = new URL(text);
    return ['https:', 'http:', 'ssh:', 'git:', 'git+ssh:'].includes(url.protocol) && url.hostname ? url.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** The hosts MoPilot works with, for the words: "GitHub and GitLab". */
const supportedNames = () =>
  new Intl.ListFormat('en', { type: 'conjunction' }).format(providers().flatMap((p) => (p.supported ? [p.name] : [])));

/** The provider that claims `host`, else the fallback (null host included: no remote, as GitHub CLI has always answered it). */
const fallbackProvider = () => /** @type {any} */ (providers().find((p) => p.fallback));
const providerOfHost = (/** @type {string | null} */ host) => (host && providers().find((p) => p.matchHost(host))) || fallbackProvider();

/**
 * What a host MoPilot recognizes but cannot work with says for each operation, in each operation's own answer shape,
 * so a caller needs no host check of its own and nothing fails silently or reaches GitHub CLI.
 * @param {{ id: string, name: string }} provider
 * @param {string | null} host
 */
function unsupportedHost(provider, host) {
  const text = `${provider.name} isn’t supported yet${host ? ` (${host})` : ''}: MoPilot works with ${supportedNames()} pull requests and issues only.`;
  const refused = async () => ({ status: /** @type {const} */ ('refused'), reason: 'unsupported_host', text, host: provider.id });
  const refusal = async () => ({ ok: /** @type {const} */ (false), error: text, unsupported: provider.id });
  const fail = async () => {
    throw new Error(text);
  };
  return {
    id: provider.id,
    name: provider.name,
    supported: false,
    text,
    readPullRequest: fail,
    readStackParents: fail,
    draftPullRequest: refused,
    createPullRequest: refused,
    mergePullRequest: refused,
    createStacker: () => ({ candidates: fail, stack: fail }),
    findStartSource: refusal,
    fetchPullRequest: refusal,
    fetchIssue: refusal,
  };
}

/** A provider ready to call: itself when it implements the operations, else its unsupported answers. */
const usable = (p, host) => (p.supported ? p : unsupportedHost(p, host));

/**
 * The provider for a git remote URL.
 * @param {unknown} remote
 */
function providerOfRemote(remote) {
  const host = remoteHost(remote);
  return usable(providerOfHost(host), host);
}

const ORIGIN = ['remote', 'get-url', 'origin'];

/**
 * The provider for `cwd`, chosen by its origin remote (no origin: the fallback, which answers as it always has), and
 * the run to call it with: the provider's own first read of origin in `cwd` gets this answer instead of a second git.
 * @param {Run} run
 * @param {string} cwd
 * @returns {Promise<{ host: any, run: Run }>}
 */
async function providerOfFolder(run, cwd) {
  const origin = await run('git', ORIGIN, { cwd, timeout: GIT_MS });
  let saved = /** @type {typeof origin | null} */ (origin);
  /** @type {Run} */
  const replay = (cmd, args, opts) => {
    if (saved && cmd === 'git' && opts.cwd === cwd && args.length === ORIGIN.length && args.every((a, i) => a === ORIGIN[i])) {
      const answer = saved;
      saved = null;
      return Promise.resolve(answer);
    }
    return run(cmd, args, opts);
  };
  return { host: providerOfRemote(origin.ok ? origin.stdout : null), run: replay };
}

/**
 * The https host of a link, lowercased, else null.
 * @param {unknown} url
 */
function linkHost(url) {
  if (typeof url !== 'string') return null;
  try {
    const u = new URL(url.trim());
    return u.protocol === 'https:' ? u.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * The provider for a pull request or issue link. Anything that is not an https link goes to the fallback, whose own
 * validation refuses it in the words it always has.
 * @param {unknown} url
 */
function providerOfUrl(url) {
  const host = linkHost(url);
  return usable(providerOfHost(host), host);
}

/**
 * The sentence for a link on a host MoPilot recognizes but does not support, else null (a GitHub link, or no link).
 * @param {unknown} url
 */
function unsupportedUrl(url) {
  const p = providerOfUrl(url);
  return p.supported ? null : /** @type {any} */ (p).text;
}

module.exports = {
  OPERATIONS,
  listProviders,
  fallbackProvider,
  remoteHost,
  providerOfRemote,
  providerOfFolder,
  providerOfUrl,
  unsupportedUrl,
  unsupportedHost,
};
