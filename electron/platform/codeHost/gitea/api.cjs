// Gitea's and Forgejo's REST API (v1) for the Gitea provider: bounded calls to the repository's own host with the token saved for that host, page-by-page lists, a repository from a remote or a pull request's link, and pull request validation.
const { giteaPullRequestUrl, isGiteaHost, pullRequestParts } = require('../../../../shared/pullRequest.mjs');
const { request } = require('../rest.cjs');
const { accountFor } = require('../tokens.cjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */
/** @typedef {{ host: string, path: string }} Repo a Gitea repository: its host and `<owner>/<name>`, lowercased */

const LIMIT = 50;
const NO_ANSWER = 'The Gitea server did not answer. Check the connection, then try again.';
const NOT_GITEA = 'This folder’s origin is not a Gitea or Forgejo repository.';
const INCOMPLETE = 'Gitea returned incomplete pull request data. Refresh to retry.';
const record = (/** @type {unknown} */ v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const string = (/** @type {unknown} */ v) => typeof v === 'string' && v.length > 0;
function invalid() {
  throw new Error(INCOMPLETE);
}
const notConnected = (/** @type {string} */ host) =>
  `${host} isn’t connected. Add your access token for ${host} in Settings → Connectors, then try again.`;
const refused = (/** @type {string} */ host) =>
  `${host} refused the saved token: it was revoked, expired or lacks a scope. Connect ${host} again in Settings → Connectors.`;

const noScope = (/** @type {string} */ host) =>
  `The token saved for ${host} lacks a scope this needs. Create one with the scopes listed in Settings → Connectors, then connect ${host} again.`;
/** A key that changes with the token saved for `host` (never the token itself), for answers that belong to its account. */
const accountKey = (/** @type {string} */ host) =>
  require('node:crypto')
    .createHash('sha256')
    .update(`${host}\0${accountFor(host)?.token ?? ''}`)
    .digest('hex')
    .slice(0, 16);

/** A failure the window can show: `auth` when the token is missing or refused, `status` the host's (0: no answer). */
class GiteaError extends Error {
  /** @param {string} message @param {{ status?: number, auth?: boolean, tooMany?: boolean }} [o] */
  constructor(message, { status = 0, auth = false, tooMany = false } = {}) {
    super(message);
    this.status = status;
    this.auth = auth;
    this.tooMany = tooMany;
  }
}

/** A HostError (all `request` throws) in the provider's words. */
function said(/** @type {InstanceType<typeof import('../rest.cjs').HostError>} */ error, /** @type {string} */ host) {
  if (error.status === 401) return new GiteaError(refused(host), { status: 401, auth: true });
  // a token without a scope a call needs: the token's problem, by name, not the repository's
  if (error.status === 403 && /scope/i.test(error.said)) return new GiteaError(noScope(host), { status: 403, auth: true });
  if (error.status === 429) return new GiteaError(`${host} is limiting requests right now. Try again in a few minutes.`, { status: 429 });
  if (error.status === 0) return new GiteaError(NO_ANSWER);
  return new GiteaError(error.said, { status: error.status });
}

/**
 * One call to `path` under the host's API with the token saved for that host. Its JSON, or a GiteaError. Only the
 * repository's own host is ever called, with only its own token.
 * @param {Repo | { host: string }} repo
 * @param {string} path
 * @param {{ method?: string, body?: unknown, timeout?: number }} [o]
 */
async function api(repo, path, o = {}) {
  const a = accountFor(repo.host);
  if (!a) throw new GiteaError(notConnected(repo.host), { auth: true });
  try {
    return await request(`https://${repo.host}/api/v1${path}`, { ...o, headers: { Authorization: `token ${a.token}` } });
  } catch (error) {
    throw said(/** @type {any} */ (error), repo.host);
  }
}

/** Each host's page size: at most LIMIT, and never more than its server returns at once (`[api] MAX_RESPONSE_ITEMS`). */
const sizes = new Map();
/**
 * The page size for `repo`'s host, read once per process: a server that returns fewer items than asked would otherwise
 * end every list at its first page.
 * @param {{ host: string }} repo
 */
async function pageSize(repo) {
  const known = sizes.get(repo.host);
  if (known) return known;
  const settings = await api(repo, '/settings/api');
  const max =
    record(settings) && Number.isSafeInteger(settings.max_response_items) && settings.max_response_items > 0
      ? settings.max_response_items
      : LIMIT;
  const size = Math.min(LIMIT, max);
  sizes.set(repo.host, size);
  return size;
}

/**
 * A list endpoint Gitea answers whole, without pages (an issue's comments, a review's comments).
 * @param {Repo} repo
 * @param {string} path
 */
async function whole(repo, path) {
  const list = await api(repo, path);
  if (!Array.isArray(list)) invalid();
  return list;
}

/**
 * Every item of a list endpoint, page by page, up to `limit`: a list that does not end by then rejects, since a part
 * of it is not an answer.
 * @param {Repo} repo
 * @param {string} path with its own query, if any
 * @param {number} [limit]
 */
async function pages(repo, path, limit = 1000) {
  const out = [];
  const join = path.includes('?') ? '&' : '?';
  const size = await pageSize(repo);
  // a list of exactly `limit` reads one more, empty, page before it is whole
  for (let page = 1; out.length <= limit; page++) {
    const list = await api(repo, `${path}${join}limit=${size}&page=${page}`);
    if (!Array.isArray(list)) invalid();
    out.push(...list);
    if (out.length > limit) break;
    if (list.length < size) return out;
  }
  throw new GiteaError('The Gitea server returned more than MoPilot reads at once. Refresh to retry.', { tooMany: true });
}

/** A repository's REST path. */
const repoPath = (/** @type {Repo} */ r) => `/repos/${r.path.split('/').map(encodeURIComponent).join('/')}`;

/**
 * A git remote's Gitea repository (https, ssh or scp-like), else null.
 * @param {unknown} remote
 * @returns {Repo | null}
 */
function repoOfRemote(remote) {
  if (typeof remote !== 'string') return null;
  const text = remote.trim();
  const m =
    /^(?:https?|ssh|git\+ssh):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/i.exec(text) ??
    /^(?:[\w.-]+@)?([\w.-]+\.[\w-]+):(?!\/\/)(.+?)(?:\.git)?\/?$/.exec(text);
  if (!m) return null;
  const host = m[1].toLowerCase();
  const path = m[2].toLowerCase();
  return isGiteaHost(host) && /^[\w.-]{1,100}\/[\w.-]{1,100}$/.test(path) ? { host, path } : null;
}

/** `cwd`'s origin as a Gitea repository, else null. @param {Run} run @param {string} cwd */
async function originRepo(run, cwd) {
  const r = await run('git', ['remote', 'get-url', 'origin'], { cwd, timeout: 10_000 });
  return r.ok ? repoOfRemote(r.stdout) : null;
}

/**
 * Refuse a pull request on a host other than `cwd`'s Gitea origin's: a link names its own host, and no token is sent
 * to one the chat's folder does not come from.
 * @param {Run} run @param {string} cwd @param {Repo} repo
 */
async function assertOriginHost(run, cwd, repo) {
  const origin = await originRepo(run, cwd);
  if (origin?.host !== repo.host)
    throw new GiteaError(`This chat’s folder is not a repository on ${repo.host}. Open the pull request from a folder cloned from there.`);
}

/**
 * A canonical pull request link's repository and number, else null.
 * @param {unknown} url
 * @returns {{ repo: Repo, number: number } | null}
 */
function pullRequestOf(url) {
  if (typeof url !== 'string' || giteaPullRequestUrl(url) !== url) return null;
  const parts = /** @type {NonNullable<ReturnType<typeof pullRequestParts>>} */ (pullRequestParts(url));
  return { repo: { host: parts.host, path: parts.repo }, number: parts.number };
}

/** Gitea's default work-in-progress prefixes: a pull request titled so is a draft. */
const WIP = /^\s*(?:wip:|\[wip\])/i;

/**
 * A pull request as Gitea's REST API answers it, validated and named as the GitHub provider names one: `{ url, number,
 * title, state, headRefName, baseRefName, isCrossRepository }`, with its head commit, whether it is a draft, and the
 * repository it comes from (`source`, null when that fork is gone). Anything else is incomplete data.
 * @param {any} pr
 * @param {Repo} repo the repository it was read from: on its host
 */
function pullRequest(pr, repo) {
  const url = record(pr) ? giteaPullRequestUrl(pr.html_url) : null;
  const of = pullRequestOf(url);
  if (
    !of ||
    of.repo.host !== repo.host ||
    of.number !== pr.number ||
    !string(pr.title) ||
    !['open', 'closed'].includes(pr.state) ||
    typeof pr.merged !== 'boolean' ||
    !record(pr.head) ||
    !string(pr.head.ref) ||
    !/^[0-9a-f]{40,64}$/i.test(pr.head.sha) ||
    !record(pr.base) ||
    !string(pr.base.ref) ||
    !record(pr.base.repo) ||
    !string(pr.base.repo.full_name) ||
    (pr.head.repo != null && (!record(pr.head.repo) || !string(pr.head.repo.full_name)))
  )
    invalid();
  const source = pr.head.repo ? String(pr.head.repo.full_name).toLowerCase() : null;
  return {
    url: /** @type {string} */ (url),
    number: /** @type {number} */ (pr.number),
    title: /** @type {string} */ (pr.title),
    state: pr.merged ? 'MERGED' : pr.state === 'open' ? 'OPEN' : 'CLOSED',
    headRefName: /** @type {string} */ (pr.head.ref),
    baseRefName: /** @type {string} */ (pr.base.ref),
    isCrossRepository: source !== String(pr.base.repo.full_name).toLowerCase(),
    head: /** @type {string} */ (pr.head.sha).toLowerCase(),
    draft: pr.draft === true || WIP.test(pr.title),
    source,
  };
}

module.exports = {
  api,
  pages,
  pageSize,
  whole,
  forgetSizes: () => sizes.clear(),
  invalid,
  record,
  string,
  repoPath,
  repoOfRemote,
  originRepo,
  assertOriginHost,
  pullRequestOf,
  pullRequest,
  GiteaError,
  NOT_GITEA,
  NO_ANSWER,
  notConnected,
  refused,
  accountKey,
};
