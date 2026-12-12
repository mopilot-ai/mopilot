// Start a chat from an Azure DevOps pull request or work item with the user's token: which one a reference names in the folder's origin repository, fetching a pull request's head for a worktree, and a work item's text quoted for the agent.
const { forkRef } = require('../../worktreeSource.cjs');
const { safeRef } = require('../../prCreate.cjs');
const { prefixUnits } = require('../../../../shared/textPrefix.mjs');
const { quotedTask, shown } = require('../../../../shared/quotedTask.mjs');
const { api, record, repoPath, originRepo, pullRequest, NOT_AZURE, NO_ANSWER, notConnected, refused } = require('./api.cjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */
/** @typedef {import('./api.cjs').Repo} Repo */
/** @typedef {{ ok: false, error: string, missing?: string }} Refusal `missing`: the project has nothing of that number */

const FETCH_MS = 120_000;
const MAX_TITLE = 256;
const INCOMPLETE = 'Azure DevOps returned incomplete data. Try again.';
/** Work item states that mean the work is over, across the process templates. */
const DONE = new Set(['closed', 'done', 'removed', 'resolved', 'completed', 'cut']);

/**
 * One pull request's or work item's JSON, or why not in words for the window. A 404 is `missing`.
 * @param {Repo} repo
 * @param {string} path under the organization
 * @param {string} what '!12' or '#12', for the words
 * @param {Refusal} missing
 * @returns {Promise<{ ok: true, value: any } | Refusal>}
 */
async function lookUp(repo, path, what, missing) {
  try {
    return { ok: true, value: await api(repo.org, path) };
  } catch (e) {
    // api throws only AzureError
    const error = /** @type {InstanceType<typeof import('./api.cjs').AzureError>} */ (e);
    if (error.auth) return { ok: false, error: error.status ? refused(repo.org) : notConnected(repo.org) };
    if (error.status === 0) return { ok: false, error: NO_ANSWER };
    if (error.status === 404) return missing;
    if (error.status === 403)
      return {
        ok: false,
        error: `The token saved for ${repo.org} can’t read ${repo.path}. Connect an account that can in Settings → Connectors.`,
      };
    console.warn(`[azureSource] ${path} in ${repo.path} failed (${error.status}): ${error.message}`);
    return { ok: false, error: `Azure DevOps couldn’t look up ${what}. Try again.` };
  }
}

/**
 * Pull request `number` of `repo`, as the GitHub provider's findPullRequest answers: `{ ok, number, title, url, state,
 * base, head, fork, own, checkout }`, with the fork's clone link (`from`) for the fetch; else why not.
 * @param {Repo} repo
 * @param {number} number
 */
async function findPullRequest(repo, number) {
  const missing = { ok: /** @type {const} */ (false), error: `${repo.path} has no pull request !${number}.`, missing: repo.path };
  const found = await lookUp(repo, `${repoPath(repo)}/pullrequests/${number}`, `!${number}`, missing);
  if (!found.ok) return found;
  let pr;
  try {
    pr = pullRequest(found.value, repo);
  } catch {
    return { ok: /** @type {const} */ (false), error: 'Azure DevOps returned incomplete pull request data. Try again.' };
  }
  if (pr.number !== number || !safeRef(pr.headRefName) || !safeRef(pr.baseRefName))
    return { ok: /** @type {const} */ (false), error: 'Azure DevOps returned incomplete pull request data. Try again.' };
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
    from: pr.fork,
  };
}

/**
 * Work item `number` of `repo`'s project: `{ ok, kind: 'issue', number, title, url, state }`, with `context` (its text
 * quoted for the agent) when `withText`; else why not.
 * @param {Repo} repo
 * @param {number} number
 * @param {boolean} withText
 */
async function findIssue(repo, number, withText) {
  const missing = {
    ok: /** @type {const} */ (false),
    error: `${repo.org}/${repo.project} has no work item #${number}.`,
    missing: repo.path,
  };
  const found = await lookUp(repo, `${repo.project}/_apis/wit/workitems/${number}`, `#${number}`, missing);
  if (!found.ok) return found;
  const item = found.value;
  const fields = record(item) && record(item.fields) ? item.fields : null;
  if (
    !fields ||
    item.id !== number ||
    typeof fields['System.Title'] !== 'string' ||
    typeof fields['System.State'] !== 'string' ||
    (withText && fields['System.Description'] != null && typeof fields['System.Description'] !== 'string')
  )
    return { ok: /** @type {const} */ (false), error: INCOMPLETE };
  // a title is one line as Azure DevOps shows it; nothing in it may break out of the line it is quoted on
  const title = prefixUnits(shown(fields['System.Title']).replace(/\s+/g, ' ').trim(), MAX_TITLE);
  const state = DONE.has(fields['System.State'].toLowerCase()) ? 'CLOSED' : 'OPEN';
  const url = `https://dev.azure.com/${repo.org}/${repo.project}/_workitems/edit/${number}`;
  const out = { ok: /** @type {const} */ (true), kind: /** @type {const} */ ('issue'), number, title, url, state };
  if (!withText) return out;
  const intro = `This chat starts from Azure DevOps work item #${number} in ${repo.org}/${repo.project} (${url}), ${fields['System.State'].toLowerCase()}.`;
  return { ...out, context: quotedTask({ link: url, intro, where: 'Azure DevOps', title, body: fields['System.Description'] ?? '' }) };
}

/** A found pull request as the GitHub provider answers it: without the fork's clone link. */
const shape = (/** @type {{ from: unknown }} */ { from: _from, ...pr }) => pr;

/**
 * The pull request or work item a parsed reference (shared/startRef.mjs) names in `cwd`'s origin repository, or why
 * not. Azure DevOps writes a pull request `!12` and a work item `#12`, in two series: `#12` is the work item, else the
 * pull request.
 * @param {Run} run
 * @param {string} cwd
 * @param {{ number: number, repo: string | null, kind: 'pull' | 'issue' | null, host?: string | null }} ref
 */
async function findStartSource(run, cwd, ref) {
  const repo = await originRepo(run, cwd);
  if (!repo) return { ok: false, error: NOT_AZURE };
  const what = ref.kind === 'issue' ? 'work item' : 'pull request';
  if (ref.host && ref.host !== 'dev.azure.com') return { ok: false, error: `That ${what} is on ${ref.host}, not on Azure DevOps.` };
  // a pull request's link names its repository, a work item's only its project
  const mine = ref.kind === 'issue' ? `${repo.org}/${repo.project}` : repo.path;
  if (ref.repo && ref.repo !== mine) return { ok: false, error: `That ${what} is in ${ref.repo}, not in ${mine}.` };
  if (ref.kind === 'pull') {
    const pr = await findPullRequest(repo, ref.number);
    return pr.ok ? shape(pr) : pr;
  }
  const item = await findIssue(repo, ref.number, false);
  if (item.ok || !('missing' in item) || ref.kind === 'issue') return item;
  const pr = await findPullRequest(repo, ref.number);
  if (pr.ok) return shape(pr);
  return 'missing' in pr ? { ok: false, error: `${repo.path} has no work item or pull request #${ref.number}.` } : pr;
}

/**
 * Find pull request `number` again and fetch its head: the repository's own open branch into its remote-tracking ref;
 * a fork's branch from the fork, and a closed one's branch from origin, into forkRef. No local branch is written.
 * @param {Run} run
 * @param {string} cwd
 * @param {unknown} number
 */
async function fetchPullRequest(run, cwd, number) {
  if (!Number.isSafeInteger(number) || /** @type {number} */ (number) < 1) return { ok: false, error: 'Invalid pull request number.' };
  const repo = await originRepo(run, cwd);
  if (!repo) return { ok: false, error: NOT_AZURE };
  const n = /** @type {number} */ (number);
  const pr = await findPullRequest(repo, n);
  if (!pr.ok) return pr;
  if (pr.fork && !pr.from)
    return { ok: false, error: `The fork pull request !${n} came from can’t be fetched: Azure DevOps did not say where it is.` };
  const from = pr.fork ? /** @type {string} */ (pr.from) : 'origin';
  const spec = pr.own ? `+refs/heads/${pr.head}:refs/remotes/origin/${pr.head}` : `+refs/heads/${pr.head}:${forkRef(n)}`;
  const f = await run('git', ['fetch', '--no-tags', from, spec], { cwd, timeout: FETCH_MS });
  if (!f.ok) {
    console.warn(`[azureSource] git fetch of pull request !${n} failed: ${f.stderr.trim()}`);
    return {
      ok: false,
      error: `Couldn’t fetch pull request !${n}’s branch ${pr.head}. Check the connection, that you can read the repository and that the branch still exists, then try again.`,
    };
  }
  return shape(pr);
}

/**
 * Work item `number` found again when the chat starts, with its text.
 * @param {Run} run
 * @param {string} cwd
 * @param {unknown} number
 */
async function fetchIssue(run, cwd, number) {
  if (!Number.isSafeInteger(number) || /** @type {number} */ (number) < 1) return { ok: false, error: 'Invalid issue number.' };
  const repo = await originRepo(run, cwd);
  if (!repo) return { ok: false, error: NOT_AZURE };
  return findIssue(repo, /** @type {number} */ (number), true);
}

module.exports = { findStartSource, findPullRequest, findIssue, fetchPullRequest, fetchIssue };
