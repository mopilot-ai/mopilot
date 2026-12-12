// Start a chat from a Gitea or Forgejo pull request or issue with the user's token: which one a reference names in the folder's origin repository, fetching a pull request's head for a worktree, and an issue's text quoted for the agent.
const { forkRef } = require('../../worktreeSource.cjs');
const { safeRef } = require('../../prCreate.cjs');
const { prefixUnits } = require('../../../../shared/textPrefix.mjs');
const { quotedTask, shown } = require('../../../../shared/quotedTask.mjs');
const { pullRequestHostName } = require('../../../../shared/pullRequest.mjs');
const { api, record, repoPath, originRepo, pullRequest, NOT_GITEA, NO_ANSWER, notConnected, refused } = require('./api.cjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */
/** @typedef {import('./api.cjs').Repo} Repo */
/** @typedef {{ ok: false, error: string, missing?: string }} Refusal `missing`: the repository has nothing of that number */

const FETCH_MS = 120_000;
const MAX_TITLE = 256;
const INCOMPLETE = 'Gitea returned incomplete data. Try again.';
const nameOf = (/** @type {Repo} */ repo) => pullRequestHostName(`https://${repo.host}/${repo.path}/pulls/1`);

/**
 * One pull request's or issue's JSON from `repo`, or why not in words for the window. A 404 is `missing`.
 * @param {Repo} repo
 * @param {string} what 'pulls' or 'issues'
 * @param {number} number
 * @param {Refusal} missing
 * @returns {Promise<{ ok: true, value: any } | Refusal>}
 */
async function lookUp(repo, what, number, missing) {
  try {
    return { ok: true, value: await api(repo, `${repoPath(repo)}/${what}/${number}`) };
  } catch (e) {
    // api throws only GiteaError
    const error = /** @type {InstanceType<typeof import('./api.cjs').GiteaError>} */ (e);
    if (error.auth) return { ok: false, error: error.status === 401 ? refused(repo.host) : notConnected(repo.host) };
    if (error.status === 0) return { ok: false, error: NO_ANSWER };
    if (error.status === 404) return missing;
    if (error.status === 403)
      return {
        ok: false,
        error: `The token saved for ${repo.host} can’t read ${repo.path}. Connect an account that can in Settings → Connectors.`,
      };
    console.warn(`[giteaSource] ${what}/${number} in ${repo.host}/${repo.path} failed (${error.status}): ${error.message}`);
    return { ok: false, error: `${nameOf(repo)} couldn’t look up #${number}. Try again.` };
  }
}

/**
 * Pull request `number` of `repo`, as the GitHub provider's findPullRequest answers: `{ ok, number, title, url, state,
 * base, head, fork, own, checkout }` (`own`: an open branch of the repository's own, worked on as itself; else a copy,
 * `pr/<n>`), else why not.
 * @param {Repo} repo
 * @param {number} number
 */
async function findPullRequest(repo, number) {
  const missing = { ok: /** @type {const} */ (false), error: `${repo.path} has no pull request #${number}.`, missing: repo.path };
  const found = await lookUp(repo, 'pulls', number, missing);
  if (!found.ok) return found;
  let pr;
  try {
    pr = pullRequest(found.value, repo);
  } catch {
    return { ok: /** @type {const} */ (false), error: 'Gitea returned incomplete pull request data. Try again.' };
  }
  if (pr.number !== number || !safeRef(pr.headRefName) || !safeRef(pr.baseRefName))
    return { ok: /** @type {const} */ (false), error: 'Gitea returned incomplete pull request data. Try again.' };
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
  };
}

/**
 * Issue `number` of `repo`: `{ ok, kind: 'issue', number, title, url, state }`, with `context` (its text quoted for
 * the agent) when `withText`; `{ ok: false, pull: true }` when the number is a pull request's (Gitea numbers both in
 * one series); else why not.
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
    issue.number !== number ||
    typeof issue.title !== 'string' ||
    typeof issue.html_url !== 'string' ||
    !issue.html_url.startsWith(`https://${repo.host}/`) ||
    !['open', 'closed'].includes(issue.state) ||
    (withText && issue.body != null && typeof issue.body !== 'string')
  )
    return { ok: /** @type {const} */ (false), error: INCOMPLETE };
  if (issue.pull_request != null)
    return { ok: /** @type {const} */ (false), error: `#${number} in ${repo.path} is a pull request.`, pull: /** @type {const} */ (true) };
  // a title is one line as the host shows it; nothing in it may break out of the line it is quoted on
  const title = prefixUnits(shown(issue.title).replace(/\s+/g, ' ').trim(), MAX_TITLE);
  const state = issue.state === 'open' ? 'OPEN' : 'CLOSED';
  const out = { ok: /** @type {const} */ (true), kind: /** @type {const} */ ('issue'), number, title, url: issue.html_url, state };
  if (!withText) return out;
  const name = nameOf(repo);
  const intro = `This chat starts from ${name} issue #${number} in ${repo.path} (${issue.html_url}), ${state.toLowerCase()}.`;
  return { ...out, context: quotedTask({ link: issue.html_url, intro, where: name, title, body: issue.body ?? '' }) };
}

/**
 * The pull request or issue a parsed reference (shared/startRef.mjs) names in `cwd`'s origin repository, or why not.
 * Gitea numbers pull requests and issues in one series, as GitHub does: `#12` is whichever it is.
 * @param {Run} run
 * @param {string} cwd
 * @param {{ number: number, repo: string | null, kind: 'pull' | 'issue' | null, host?: string | null }} ref
 */
async function findStartSource(run, cwd, ref) {
  const repo = await originRepo(run, cwd);
  if (!repo) return { ok: false, error: NOT_GITEA };
  const what = ref.kind === 'issue' ? 'issue' : 'pull request';
  if (ref.host && ref.host !== repo.host) return { ok: false, error: `That ${what} is on ${ref.host}, not on ${repo.host}.` };
  if (ref.repo && ref.repo !== repo.path) return { ok: false, error: `That ${what} is in ${ref.repo}, not in ${repo.path}.` };
  if (ref.kind === 'pull') return findPullRequest(repo, ref.number);
  const issue = await findIssue(repo, ref.number, false);
  if (!issue.ok && 'pull' in issue) return findPullRequest(repo, ref.number);
  return issue.ok || !('missing' in issue) || ref.kind === 'issue'
    ? issue
    : { ok: false, error: `${repo.path} has no pull request or issue #${ref.number}.` };
}

/**
 * Find pull request `number` again and fetch its head: the repository's own open branch into its remote-tracking
 * ref, any other one's head (Gitea keeps it as refs/pull/<n>/head) into forkRef. No local branch is written.
 * @param {Run} run
 * @param {string} cwd
 * @param {unknown} number
 */
async function fetchPullRequest(run, cwd, number) {
  if (!Number.isSafeInteger(number) || /** @type {number} */ (number) < 1) return { ok: false, error: 'Invalid pull request number.' };
  const repo = await originRepo(run, cwd);
  if (!repo) return { ok: false, error: NOT_GITEA };
  const n = /** @type {number} */ (number);
  const pr = await findPullRequest(repo, n);
  if (!pr.ok) return pr;
  const spec = pr.own ? `+refs/heads/${pr.head}:refs/remotes/origin/${pr.head}` : `+refs/pull/${n}/head:${forkRef(n)}`;
  const f = await run('git', ['fetch', '--no-tags', 'origin', spec], { cwd, timeout: FETCH_MS });
  if (!f.ok) {
    console.warn(`[giteaSource] git fetch of pull request #${n} failed: ${f.stderr.trim()}`);
    return {
      ok: false,
      error: `Couldn’t fetch pull request #${n} from origin. Check the connection and that you can read the repository, then try again.`,
    };
  }
  return pr;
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
  if (!repo) return { ok: false, error: NOT_GITEA };
  return findIssue(repo, /** @type {number} */ (number), true);
}

module.exports = { findStartSource, findPullRequest, findIssue, fetchPullRequest, fetchIssue };
