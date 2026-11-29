// Bitbucket Cloud's REST API for the Bitbucket provider: bounded calls with the user's own saved token, page-by-page lists that never follow a link off the API, a repository from a remote or a pull request's link, and pull request validation.
const { bitbucketPullRequestUrl, pullRequestParts } = require('../../../../shared/pullRequest.mjs');
const { request } = require('../rest.cjs');
const { accountFor } = require('../tokens.cjs');
const { createHash } = require('node:crypto');

/** @typedef {import('../../prCreate.cjs').Run} Run */
/** @typedef {{ path: string }} Repo a Bitbucket Cloud repository: `<workspace>/<slug>`, lowercased */

const HOST = 'bitbucket.org';
const API = 'https://api.bitbucket.org/2.0';
const PAGE_LEN = 50;
const NOT_CONNECTED = 'Bitbucket isn’t connected. Add your Bitbucket API token in Settings → Connectors, then try again.';
const REFUSED =
  'Bitbucket refused the saved token: it was revoked, expired or lacks a scope. Connect Bitbucket again in Settings → Connectors.';
const NO_ANSWER = 'Bitbucket did not answer. Check the connection, then try again.';
const LIMITED = 'Bitbucket is limiting requests right now. Try again in a few minutes.';
const NO_SCOPE =
  'The saved Bitbucket token lacks a scope this needs. Create one with the scopes listed in Settings → Connectors, then connect Bitbucket again.';
const NOT_BITBUCKET = 'This folder’s origin is not a Bitbucket Cloud repository.';
const INCOMPLETE = 'Bitbucket returned incomplete pull request data. Refresh to retry.';
const record = (/** @type {unknown} */ v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const string = (/** @type {unknown} */ v) => typeof v === 'string' && v.length > 0;
function invalid() {
  throw new Error(INCOMPLETE);
}

/** A failure the window can show: `auth` when the token is missing or refused, `status` the host's (0: no answer). */
class BitbucketError extends Error {
  /** @param {string} message @param {{ status?: number, auth?: boolean, tooMany?: boolean }} [o] */
  constructor(message, { status = 0, auth = false, tooMany = false } = {}) {
    super(message);
    this.status = status;
    this.auth = auth;
    this.tooMany = tooMany;
  }
}

/** The saved account: an Atlassian API token with its account's email. */
function account() {
  const a = accountFor(HOST);
  if (!a || !a.user) throw new BitbucketError(NOT_CONNECTED, { auth: true });
  return a;
}

/** The Authorization header for an Atlassian API token: Basic, with its account's email. */
const basic = (/** @type {string} */ user, /** @type {string} */ token) => `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}`;

/** A key that changes with the saved token (never the token itself), for answers that belong to its account. */
const accountKey = () => createHash('sha256').update(account().token).digest('hex').slice(0, 16);

/** A HostError (all `request` throws) in the provider's words: a refused token says so, no answer says so, else Bitbucket's own words. */
function said(/** @type {InstanceType<typeof import('../rest.cjs').HostError>} */ error) {
  if (error.status === 401) return new BitbucketError(REFUSED, { status: 401, auth: true });
  // a token without a scope a call needs: the token's problem, by name, not the repository's
  if (error.status === 403 && /scope|privilege/i.test(error.said)) return new BitbucketError(NO_SCOPE, { status: 403, auth: true });
  if (error.status === 429) return new BitbucketError(LIMITED, { status: 429 });
  if (error.status === 0) return new BitbucketError(NO_ANSWER);
  return new BitbucketError(error.said, { status: error.status });
}

/**
 * One call to `path` under the API with the saved token, as the user. Its JSON, or a BitbucketError.
 * @param {string} path
 * @param {{ method?: string, body?: unknown, timeout?: number }} [o]
 */
async function api(path, o = {}) {
  const a = account();
  const Authorization = basic(/** @type {string} */ (a.user), a.token);
  try {
    return await request(`${API}${path}`, { ...o, headers: { Authorization } });
  } catch (error) {
    throw said(/** @type {InstanceType<typeof import('../rest.cjs').HostError>} */ (error));
  }
}

/**
 * Every value of a list endpoint, page by page, up to `limit`: a list that does not end by then rejects, since a part
 * of it is not an answer. Only a `next` link on the API itself is followed, so the token never leaves for another host.
 * @param {string} path with its own query, if any
 * @param {number} [limit]
 */
async function pages(path, limit = 1000) {
  const out = [];
  let next = `${path}${path.includes('?') ? '&' : '?'}pagelen=${PAGE_LEN}`;
  while (out.length < limit) {
    const page = await api(next);
    if (!record(page) || !Array.isArray(page.values)) invalid();
    out.push(...page.values);
    if (page.next === undefined || page.next === null) return out;
    if (typeof page.next !== 'string' || !page.next.startsWith(`${API}/`)) invalid();
    next = page.next.slice(API.length);
  }
  throw new BitbucketError('Bitbucket returned more than MoPilot reads at once. Refresh to retry.', { tooMany: true });
}

/** A value quoted for Bitbucket's query language (`q`). */
const quoted = (/** @type {string} */ s) => `"${s.replace(/["\\]/g, (c) => `\\${c}`)}"`;

/** A repository's REST path. */
const repoPath = (/** @type {Repo} */ r) => `/repositories/${r.path.split('/').map(encodeURIComponent).join('/')}`;

/**
 * A git remote's Bitbucket Cloud repository (https, ssh or scp-like), else null.
 * @param {unknown} remote
 * @returns {Repo | null}
 */
function repoOfRemote(remote) {
  if (typeof remote !== 'string') return null;
  const text = remote.trim();
  const m =
    /^(?:https?|ssh|git\+ssh):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/i.exec(text) ??
    /^(?:[\w.-]+@)?([\w.-]+\.[\w-]+):(?!\/\/)(.+?)(?:\.git)?\/?$/.exec(text);
  if (!m || m[1].toLowerCase() !== HOST) return null;
  const path = m[2].toLowerCase();
  return /^[a-z0-9_-]{1,100}\/[a-z0-9_.-]{1,100}$/.test(path) ? { path } : null;
}

/** `cwd`'s origin as a Bitbucket Cloud repository, else null. @param {Run} run @param {string} cwd */
async function originRepo(run, cwd) {
  const r = await run('git', ['remote', 'get-url', 'origin'], { cwd, timeout: 10_000 });
  return r.ok ? repoOfRemote(r.stdout) : null;
}

/**
 * Refuse a pull request when `cwd` is not a Bitbucket Cloud repository: a link alone never sends the user's token on
 * behalf of a folder that does not come from Bitbucket.
 * @param {Run} run @param {string} cwd
 */
async function assertOrigin(run, cwd) {
  if (!(await originRepo(run, cwd)))
    throw new BitbucketError(
      'This chat’s folder is not a Bitbucket Cloud repository. Open the pull request from a folder cloned from there.',
    );
}

/**
 * A canonical pull request link's repository and number, else null.
 * @param {unknown} url
 * @returns {{ repo: Repo, id: number } | null}
 */
function pullRequestOf(url) {
  if (typeof url !== 'string' || bitbucketPullRequestUrl(url) !== url) return null;
  const parts = /** @type {NonNullable<ReturnType<typeof pullRequestParts>>} */ (pullRequestParts(url));
  return { repo: { path: parts.repo }, id: parts.number };
}

const STATES = /** @type {Record<string, string>} */ ({ OPEN: 'OPEN', MERGED: 'MERGED', DECLINED: 'CLOSED', SUPERSEDED: 'CLOSED' });

/**
 * A pull request as Bitbucket's REST API answers it, validated and named as the GitHub provider names one: `{ url,
 * number, title, state, headRefName, baseRefName, isCrossRepository }`, with its head's (short) hash and the
 * repository it comes from (`source`, null when that fork is gone). Anything else is incomplete data.
 * @param {any} pr
 */
function pullRequest(pr) {
  const url = record(pr) && record(pr.links) && record(pr.links.html) ? bitbucketPullRequestUrl(pr.links.html.href) : null;
  const of = pullRequestOf(url);
  const src = record(pr?.source) ? pr.source : null;
  const dst = record(pr?.destination) ? pr.destination : null;
  if (
    !of ||
    of.id !== pr.id ||
    !string(pr.title) ||
    !Object.hasOwn(STATES, pr.state) ||
    !src ||
    !dst ||
    !record(src.branch) ||
    !string(src.branch.name) ||
    !record(dst.branch) ||
    !string(dst.branch.name) ||
    !record(src.commit) ||
    !/^[0-9a-f]{7,64}$/i.test(src.commit.hash) ||
    !record(dst.repository) ||
    !string(dst.repository.full_name) ||
    (src.repository != null && (!record(src.repository) || !string(src.repository.full_name)))
  )
    invalid();
  const source = src.repository ? String(src.repository.full_name).toLowerCase() : null;
  // the source names a repository the head is fetched from: nothing but a workspace and a slug
  if (source !== null && !/^[a-z0-9_-]{1,100}\/[a-z0-9_.-]{1,100}$/.test(source)) invalid();
  return {
    url: /** @type {string} */ (url),
    number: /** @type {number} */ (pr.id),
    title: /** @type {string} */ (pr.title),
    state: STATES[pr.state],
    headRefName: /** @type {string} */ (src.branch.name),
    baseRefName: /** @type {string} */ (dst.branch.name),
    isCrossRepository: source !== String(dst.repository.full_name).toLowerCase(),
    short: /** @type {string} */ (src.commit.hash).toLowerCase(),
    draft: pr.draft === true,
    source,
  };
}

module.exports = {
  api,
  pages,
  invalid,
  record,
  string,
  repoPath,
  quoted,
  repoOfRemote,
  originRepo,
  assertOrigin,
  pullRequestOf,
  pullRequest,
  BitbucketError,
  HOST,
  API,
  NOT_CONNECTED,
  NOT_BITBUCKET,
  REFUSED,
  NO_ANSWER,
  NO_SCOPE,
  accountKey,
  basic,
};
