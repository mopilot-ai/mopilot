// Start a chat from a Bitbucket Cloud pull request or issue with the user's token: which one a reference names in the folder's origin repository, fetching a pull request's head for a worktree, and an issue's text quoted for the agent.
const { forkRef } = require('../../worktreeSource.cjs');
const { safeRef } = require('../../prCreate.cjs');
const { prefixUnits } = require('../../../../shared/textPrefix.mjs');
const { quotedTask, shown } = require('../../../../shared/quotedTask.mjs');
const { api, record, repoPath, originRepo, pullRequest, HOST, NOT_BITBUCKET, NOT_CONNECTED, REFUSED, NO_ANSWER } = require('./api.cjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */
/** @typedef {import('./api.cjs').Repo} Repo */
/** @typedef {{ ok: false, error: string, missing?: string }} Refusal `missing`: the repository has nothing of that number */

const FETCH_MS = 120_000;
const MAX_TITLE = 256;
const INCOMPLETE = 'Bitbucket returned incomplete data. Try again.';
/** Bitbucket's issue states: the ones still to do are open. */
const OPEN_ISSUE = new Set(['new', 'open', 'on hold']);
const ISSUE_STATES = new Set([...OPEN_ISSUE, 'resolved', 'invalid', 'duplicate', 'wontfix', 'closed']);

/**
 * One pull request's or issue's JSON from `repo`, or why not in words for the window. A 404 is `missing` (an issue
 * tracker that is off answers so too).
 * @param {Repo} repo
 * @param {string} what 'pullrequests' or 'issues'
 * @param {number} number
 * @param {Refusal} missing
 * @returns {Promise<{ ok: true, value: any } | Refusal>}
 */
async function lookUp(repo, what, number, missing) {
  try {
    return { ok: true, value: await api(`${repoPath(repo)}/${what}/${number}`) };
  } catch (e) {
    // api throws only BitbucketError
    const error = /** @type {InstanceType<typeof import('./api.cjs').BitbucketError>} */ (e);
    if (error.auth) return { ok: false, error: error.status === 401 ? REFUSED : NOT_CONNECTED };
    if (error.status === 0) return { ok: false, error: NO_ANSWER };
    if (error.status === 404) return missing;
    if (error.status === 403)
      return {
        ok: false,
        error: `The saved Bitbucket token can’t read ${repo.path}. Connect an account that can in Settings → Connectors.`,
      };
    console.warn(`[bitbucketSource] ${what}/${number} in ${repo.path} failed (${error.status}): ${error.message}`);
    return { ok: false, error: `Bitbucket couldn’t look up #${number}. Try again.` };
  }
}

/**
 * Pull request `number` of `repo`, as the GitHub provider's findPullRequest answers: `{ ok, number, title, url, state,
 * base, head, fork, own, checkout, source }` (`own`: an open branch of the repository's own, worked on as itself;
 * else a copy, `pr/<n>`; `source` the repository its head comes from), else why not.
 * @param {Repo} repo
 * @param {number} number
 */
async function findPullRequest(repo, number) {
  const missing = { ok: /** @type {const} */ (false), error: `${repo.path} has no pull request #${number}.`, missing: repo.path };
  const found = await lookUp(repo, 'pullrequests', number, missing);
  if (!found.ok) return found;
  let pr;
  try {
    pr = pullRequest(found.value);
  } catch {
    return { ok: /** @type {const} */ (false), error: 'Bitbucket returned incomplete pull request data. Try again.' };
  }
  if (pr.number !== number || !safeRef(pr.headRefName) || !safeRef(pr.baseRefName))
    return { ok: /** @type {const} */ (false), error: 'Bitbucket returned incomplete pull request data. Try again.' };
  const fork = pr.isCrossRepository;
  const own = !fork && pr.state === 'OPEN';
  return {
    ok: /** @type {const} */ (true),
    number,
    title: pr.title.slice(0, MAX_TITLE),
    url: pr.url,
    state: pr.state,
    base: pr.baseRefName,
    head: pr.headRefName,
    fork,
    own,
    checkout: own ? pr.headRefName : `pr/${number}`,
    source: pr.source,
  };
}

/**
 * Issue `number` of `repo`: `{ ok, kind: 'issue', number, title, url, state }`, with `context` (its text quoted for
 * the agent) when `withText`; else why not.
 * @param {Repo} repo
 * @param {number} number
 * @param {boolean} withText
 */
async function findIssue(repo, number, withText) {
  const missing = { ok: /** @type {const} */ (false), error: `${repo.path} has no issue #${number}.`, missing: repo.path };
  const found = await lookUp(repo, 'issues', number, missing);
  if (!found.ok) return found;
  const issue = found.value;
  if (
    !record(issue) ||
    issue.id !== number ||
    typeof issue.title !== 'string' ||
    !ISSUE_STATES.has(issue.state) ||
    !record(issue.links) ||
    !record(issue.links.html) ||
    typeof issue.links.html.href !== 'string' ||
    !issue.links.html.href.startsWith(`https://${HOST}/`) ||
    (withText && issue.content != null && (!record(issue.content) || typeof issue.content.raw !== 'string'))
  )
    return { ok: /** @type {const} */ (false), error: INCOMPLETE };
  // a title is one line as Bitbucket shows it; nothing in it may break out of the line it is quoted on
  const title = prefixUnits(shown(issue.title).replace(/\s+/g, ' ').trim(), MAX_TITLE);
  const state = OPEN_ISSUE.has(issue.state) ? 'OPEN' : 'CLOSED';
  const url = issue.links.html.href;
  const out = { ok: /** @type {const} */ (true), kind: /** @type {const} */ ('issue'), number, title, url, state };
  if (!withText) return out;
  const intro = `This chat starts from Bitbucket issue #${number} in ${repo.path} (${url}), ${state.toLowerCase()}.`;
  return { ...out, context: quotedTask({ link: url, intro, where: 'Bitbucket', title, body: issue.content?.raw ?? '' }) };
}

/** A found pull request as the GitHub provider answers it: without the repository its head comes from. */
const shape = (/** @type {{ source: unknown }} */ { source: _source, ...pr }) => pr;

/**
 * The pull request or issue a parsed reference (shared/startRef.mjs) names in `cwd`'s origin repository, or why not.
 * Bitbucket numbers pull requests and issues apart: `#12` is the pull request, else the issue.
 * @param {Run} run
 * @param {string} cwd
 * @param {{ number: number, repo: string | null, kind: 'pull' | 'issue' | null, host?: string | null }} ref
 */
async function findStartSource(run, cwd, ref) {
  const repo = await originRepo(run, cwd);
  if (!repo) return { ok: false, error: NOT_BITBUCKET };
  const what = ref.kind === 'issue' ? 'issue' : 'pull request';
  if (ref.host && ref.host !== HOST) return { ok: false, error: `That ${what} is on ${ref.host}, not on ${HOST}.` };
  if (ref.repo && ref.repo !== repo.path) return { ok: false, error: `That ${what} is in ${ref.repo}, not in ${repo.path}.` };
  if (ref.kind === 'issue') return findIssue(repo, ref.number, false);
  const pr = await findPullRequest(repo, ref.number);
  if (pr.ok) return shape(pr);
  if (!('missing' in pr) || ref.kind === 'pull') return pr;
  const issue = await findIssue(repo, ref.number, false);
  return issue.ok || !('missing' in issue) ? issue : { ok: false, error: `${repo.path} has no pull request or issue #${ref.number}.` };
}

/**
 * Find pull request `number` again and fetch its head: the repository's own open branch into its remote-tracking
 * ref, any other one's branch (Bitbucket keeps no pull request refs) from the repository it comes from into forkRef.
 * No local branch is written.
 * @param {Run} run
 * @param {string} cwd
 * @param {unknown} number
 */
async function fetchPullRequest(run, cwd, number) {
  if (!Number.isSafeInteger(number) || /** @type {number} */ (number) < 1) return { ok: false, error: 'Invalid pull request number.' };
  const repo = await originRepo(run, cwd);
  if (!repo) return { ok: false, error: NOT_BITBUCKET };
  const n = /** @type {number} */ (number);
  const pr = await findPullRequest(repo, n);
  if (!pr.ok) return pr;
  if (!pr.own && !pr.source)
    return { ok: false, error: `The repository pull request #${n} came from is gone, so its commits can’t be fetched.` };
  const from = pr.own ? 'origin' : `https://${HOST}/${pr.source}.git`;
  const spec = pr.own ? `+refs/heads/${pr.head}:refs/remotes/origin/${pr.head}` : `+refs/heads/${pr.head}:${forkRef(n)}`;
  const f = await run('git', ['fetch', '--no-tags', from, spec], { cwd, timeout: FETCH_MS });
  if (!f.ok) {
    console.warn(`[bitbucketSource] git fetch of pull request #${n} failed: ${f.stderr.trim()}`);
    return {
      ok: false,
      error: `Couldn’t fetch pull request #${n}’s branch ${pr.head}. Check the connection, that you can read the repository and that the branch still exists, then try again.`,
    };
  }
  return shape(pr);
}

/**
 * Issue `number` found again when the chat starts, with its text.
 * @param {Run} run
 * @param {string} cwd
 * @param {unknown} number
 */
async function fetchIssue(run, cwd, number) {
  if (!Number.isSafeInteger(number) || /** @type {number} */ (number) < 1) return { ok: false, error: 'Invalid issue number.' };
  const repo = await originRepo(run, cwd);
  if (!repo) return { ok: false, error: NOT_BITBUCKET };
  return findIssue(repo, /** @type {number} */ (number), true);
}

module.exports = { findStartSource, findPullRequest, findIssue, fetchPullRequest, fetchIssue };
