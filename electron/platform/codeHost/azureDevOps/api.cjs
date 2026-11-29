// Azure DevOps's REST API (7.1) for the Azure DevOps provider: bounded calls to dev.azure.com with the personal access token saved for the repository's organization, page-by-page lists, a repository from a remote or a pull request's link, and pull request validation.
const { createHash } = require('node:crypto');
const { azureDevOpsLink, azurePullRequestUrl } = require('../../../../shared/pullRequest.mjs');
const { request } = require('../rest.cjs');
const { accountFor } = require('../tokens.cjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */
/** @typedef {{ org: string, project: string, repo: string, path: string }} Repo names lowercased as a URL path encodes them; `path` is `<org>/<project>/<repo>` */

const VERSION = 'api-version=7.1';
const PAGE = 100;
const NO_ANSWER = 'Azure DevOps did not answer. Check the connection, then try again.';
const NOT_AZURE = 'This folder’s origin is not an Azure DevOps repository.';
const INCOMPLETE = 'Azure DevOps returned incomplete pull request data. Refresh to retry.';
const LIMITED = 'Azure DevOps is limiting requests right now. Try again in a few minutes.';
/** A name as a URL path encodes it: what a link and a remote agree on. */
const NAME = /^(?:[\w.~!$&'()*+,;=@-]|%[0-9a-f]{2}){1,256}$/;
const ORG = /^[a-z0-9][a-z0-9-]{0,49}$/;
const record = (/** @type {unknown} */ v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const string = (/** @type {unknown} */ v) => typeof v === 'string' && v.length > 0;
function invalid() {
  throw new Error(INCOMPLETE);
}
/** Where the token for an organization is kept (codeHost/tokens.cjs). */
const accountKeyOf = (/** @type {string} */ org) => `dev.azure.com/${org}`;
const notConnected = (/** @type {string} */ org) =>
  `Azure DevOps isn’t connected for ${org}. Add a personal access token for the ${org} organization in Settings → Connectors, then try again.`;
const refused = (/** @type {string} */ org) =>
  `Azure DevOps refused the token saved for ${org}: it was revoked, expired or lacks a scope. Connect ${org} again in Settings → Connectors.`;

/** A failure the window can show: `auth` when the token is missing or refused, `status` the host's (0: no answer). */
class AzureError extends Error {
  /** @param {string} message @param {{ status?: number, auth?: boolean, tooMany?: boolean }} [o] */
  constructor(message, { status = 0, auth = false, tooMany = false } = {}) {
    super(message);
    this.status = status;
    this.auth = auth;
    this.tooMany = tooMany;
  }
}

/** The Authorization header for a personal access token: Basic, with no user name. */
const basic = (/** @type {string} */ token) => `Basic ${Buffer.from(`:${token}`).toString('base64')}`;

/** A HostError (all `request` throws) in the provider's words. */
function said(/** @type {InstanceType<typeof import('../rest.cjs').HostError>} */ error, /** @type {string} */ org) {
  // Azure DevOps answers a token it does not accept with its sign-in page (203) as often as with a 401
  // … or with that page after a redirect: a success that is not JSON is a token it did not accept too
  if (error.status === 401 || error.status === 203 || (error.status >= 200 && error.status < 300))
    return new AzureError(refused(org), { status: 401, auth: true });
  if (error.status === 403 && /scope/i.test(error.said)) return new AzureError(refused(org), { status: 403, auth: true });
  if (error.status === 429) return new AzureError(LIMITED, { status: 429 });
  if (error.status === 0) return new AzureError(NO_ANSWER);
  return new AzureError(error.said, { status: error.status });
}

/**
 * One call to `https://dev.azure.com/<org>/<path>` with the token saved for that organization. Its JSON, or an
 * AzureError. The API version is added to the query.
 * @param {string} org
 * @param {string} path
 * @param {{ method?: string, body?: unknown, timeout?: number, version?: string }} [o]
 */
async function api(org, path, { version = VERSION, ...o } = {}) {
  const a = accountFor(accountKeyOf(org));
  if (!a) throw new AzureError(notConnected(org), { auth: true });
  try {
    return await request(`https://dev.azure.com/${org}/${path}${path.includes('?') ? '&' : '?'}${version}`, {
      ...o,
      // ask for a 401 rather than a redirect to the sign-in page when the token is not accepted
      headers: { Authorization: basic(a.token), 'X-TFS-FedAuthRedirect': 'Suppress' },
    });
  } catch (error) {
    throw said(/** @type {any} */ (error), org);
  }
}

/** The repository's REST path, under its organization. */
const repoPath = (/** @type {Repo} */ r) => `${r.project}/_apis/git/repositories/${r.repo}`;

/**
 * Every value of a list endpoint, page by page, up to `limit`: a list that does not end by then rejects.
 * @param {Repo} repo
 * @param {string} path under the organization, with its own query, if any
 * @param {number} [limit]
 */
async function pages(repo, path, limit = 1000) {
  const out = [];
  const join = path.includes('?') ? '&' : '?';
  // a list of exactly `limit` reads one more, empty, page before it is whole
  for (let skip = 0; out.length <= limit; skip += PAGE) {
    const page = await api(repo.org, `${path}${join}$top=${PAGE}&$skip=${skip}`);
    if (!record(page) || !Array.isArray(page.value)) invalid();
    out.push(...page.value);
    if (out.length > limit) break;
    if (page.value.length < PAGE) return out;
  }
  throw new AzureError('Azure DevOps returned more than MoPilot reads at once. Refresh to retry.', { tooMany: true });
}

/** A name as a URL path encodes it, lowercased, else null. */
function nameOf(/** @type {string} */ raw) {
  const n = /[\s"#<>?\\^`{|}]/.test(raw) ? raw.replace(/[\s"#<>?\\^`{|}]/g, (c) => encodeURIComponent(c)) : raw;
  return NAME.test(n) ? n.toLowerCase() : null;
}

/**
 * A git remote's Azure DevOps repository (dev.azure.com or a legacy <org>.visualstudio.com, https or ssh), else null.
 * @param {unknown} remote
 * @returns {Repo | null}
 */
function repoOfRemote(remote) {
  if (typeof remote !== 'string') return null;
  const text = remote.trim().replace(/\.git$/, '');
  // the project may be left out when the repository is named after it
  const https =
    // https://[user@]dev.azure.com/<org>/[<project>/]_git/<repo>
    /^https:\/\/(?:[^@/]+@)?dev\.azure\.com\/([^/]+)\/(?:([^/]+)\/)?_git\/([^/]+)\/?$/i.exec(text) ??
    // https://<org>.visualstudio.com/[DefaultCollection/][<project>/]_git/<repo>
    /^https:\/\/(?:[^@/]+@)?([a-z0-9-]+)\.visualstudio\.com\/(?:DefaultCollection\/)?(?:(?!DefaultCollection\/)([^/]+)\/)?_git\/([^/]+)\/?$/i.exec(
      text,
    );
  const parts = https
    ? [https[1], https[2] ?? https[3], https[3]]
    : // git@ssh.dev.azure.com:v3/<org>/<project>/<repo>, ssh://git@ssh.dev.azure.com/v3/…, <org>@vs-ssh.visualstudio.com:v3/…
      /^(?:ssh:\/\/)?[^@\s]+@(?:ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com)(?::|\/)(?:\d+\/)?v3\/([^/]+)\/([^/]+)\/([^/]+)\/?$/i
        .exec(text)
        ?.slice(1);
  if (!parts) return null;
  const [org, project, repo] = [parts[0].toLowerCase(), nameOf(parts[1]), nameOf(parts[2])];
  return ORG.test(org) && project && repo ? { org, project, repo, path: `${org}/${project}/${repo}` } : null;
}

/** `cwd`'s origin as an Azure DevOps repository, else null. @param {Run} run @param {string} cwd */
async function originRepo(run, cwd) {
  const r = await run('git', ['remote', 'get-url', 'origin'], { cwd, timeout: 10_000 });
  return r.ok ? repoOfRemote(r.stdout) : null;
}

/**
 * Refuse a pull request when `cwd` is not an Azure DevOps repository of the link's organization: a link alone never
 * sends an organization's token on behalf of a folder that does not come from it.
 * @param {Run} run @param {string} cwd @param {Repo} repo
 */
async function assertOrigin(run, cwd, repo) {
  const origin = await originRepo(run, cwd);
  if (origin?.org !== repo.org)
    throw new AzureError(
      `This chat’s folder is not an Azure DevOps repository of ${repo.org}. Open the pull request from a folder cloned from there.`,
    );
}

/**
 * A canonical pull request link's repository and number, else null.
 * @param {unknown} url
 * @returns {{ repo: Repo, id: number } | null}
 */
function pullRequestOf(url) {
  if (typeof url !== 'string' || azurePullRequestUrl(url) !== url) return null;
  const l = /** @type {NonNullable<ReturnType<typeof azureDevOpsLink>>} */ (azureDevOpsLink(url));
  const repo = /** @type {string} */ (l.repo);
  return { repo: { org: l.org, project: l.project, repo, path: `${l.org}/${l.project}/${repo}` }, id: l.number };
}

/** The canonical link of pull request `id` in `repo`. */
const linkOf = (/** @type {Repo} */ r, /** @type {number} */ id) =>
  `https://dev.azure.com/${r.org}/${r.project}/_git/${r.repo}/pullrequest/${id}`;

const STATES = /** @type {Record<string, string>} */ ({ active: 'OPEN', completed: 'MERGED', abandoned: 'CLOSED' });
const BRANCH = /^refs\/heads\/(.+)$/;

/**
 * A pull request as Azure DevOps's REST API answers it, validated and named as the GitHub provider names one: `{ url,
 * number, title, state, headRefName, baseRefName, isCrossRepository }`, with its head commit, whether it is a draft,
 * and the fork it comes from (`fork`, its clone link, null for the repository's own). Anything else is incomplete data.
 * A list's pull request may have no head commit yet (a new one Azure DevOps has not merged trially): `head` is then
 * null, and only a read of the one pull request (`needHead`) refuses it.
 * @param {any} pr
 * @param {Repo} repo the repository it was read from
 * @param {{ needHead?: boolean }} [o]
 */
function pullRequest(pr, repo, { needHead = true } = {}) {
  const head = record(pr) ? BRANCH.exec(pr.sourceRefName ?? '') : null;
  const base = record(pr) ? BRANCH.exec(pr.targetRefName ?? '') : null;
  if (
    !head ||
    !base ||
    !Number.isSafeInteger(pr.pullRequestId) ||
    pr.pullRequestId < 1 ||
    !string(pr.title) ||
    !Object.hasOwn(STATES, pr.status) ||
    (pr.lastMergeSourceCommit == null
      ? needHead
      : !record(pr.lastMergeSourceCommit) || !/^[0-9a-f]{40}$/i.test(pr.lastMergeSourceCommit.commitId)) ||
    (pr.forkSource != null && (!record(pr.forkSource) || !record(pr.forkSource.repository)))
  )
    invalid();
  const remote = pr.forkSource?.repository?.remoteUrl;
  return {
    url: linkOf(repo, pr.pullRequestId),
    number: /** @type {number} */ (pr.pullRequestId),
    title: /** @type {string} */ (pr.title),
    state: STATES[pr.status],
    headRefName: /** @type {RegExpExecArray} */ (head)[1],
    baseRefName: /** @type {RegExpExecArray} */ (base)[1],
    isCrossRepository: pr.forkSource != null,
    head: pr.lastMergeSourceCommit ? /** @type {string} */ (pr.lastMergeSourceCommit.commitId).toLowerCase() : null,
    draft: pr.isDraft === true,
    // a fork's clone link, only on Azure DevOps itself: it is where its head is fetched from
    fork:
      typeof remote === 'string' && /^https:\/\/(?:[^@/]+@)?(?:dev\.azure\.com|[a-z0-9-]+\.visualstudio\.com)\//i.test(remote)
        ? remote
        : null,
  };
}

/** A key that changes with the token saved for `org` (never the token itself), for answers that belong to its account. */
const accountKey = (/** @type {string} */ org) =>
  createHash('sha256')
    .update(`${org}\0${accountFor(accountKeyOf(org))?.token}`)
    .digest('hex')
    .slice(0, 16);

module.exports = {
  api,
  pages,
  invalid,
  record,
  string,
  repoPath,
  repoOfRemote,
  originRepo,
  assertOrigin,
  pullRequestOf,
  pullRequest,
  linkOf,
  accountKey,
  accountKeyOf,
  basic,
  AzureError,
  NOT_AZURE,
  NO_ANSWER,
  ORG,
  notConnected,
  refused,
};
