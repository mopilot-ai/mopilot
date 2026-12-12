// Start a chat from a GitLab merge request or issue through glab: which one a reference names in the folder's origin project, fetching a merge request's head for a worktree, and an issue's text quoted for the agent.
const { forkRef } = require('../../worktreeSource.cjs');
const { safeRef } = require('../../prCreate.cjs');
const { prefixUnits } = require('../../../../shared/textPrefix.mjs');
const { quotedTask, shown } = require('../../../../shared/quotedTask.mjs');
const {
  call,
  said,
  record,
  originProject,
  projectId,
  mergeRequest,
  signInProblem,
  notFound,
  forbidden,
  SIGN_IN,
  NO_ANSWER,
  NOT_GITLAB,
} = require('./glab.cjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */
/** @typedef {import('./glab.cjs').Project} Project */
/** @typedef {{ ok: false, error: string, missing?: string }} Refusal `missing`: the project has nothing of that number */

const FETCH_MS = 120_000;
const MAX_TITLE = 256;
const ISSUE_STATES = /** @type {Record<string, string>} */ ({ opened: 'OPEN', closed: 'CLOSED' });

/**
 * One merge request's or issue's JSON from `cwd`'s origin project, or why not in words for the window (glab's own go
 * to the log). A 404 is `missing`.
 * @param {Run} run
 * @param {string} cwd
 * @param {Project} project
 * @param {string} what 'merge_requests' or 'issues'
 * @param {number} number
 * @param {Refusal} missing
 * @returns {Promise<{ ok: true, value: any } | Refusal>}
 */
async function lookUp(run, cwd, project, what, number, missing) {
  const r = await call(run, cwd, project, `${projectId(project)}/${what}/${number}`);
  if (!r.ok) {
    const text = said(r);
    if (signInProblem(text)) return { ok: false, error: SIGN_IN };
    if (notFound(text)) return missing;
    if (forbidden(text))
      return {
        ok: false,
        error: `GitLab CLI can’t see ${project.path}. Sign in with an account that can read it: run \`glab auth login\`.`,
      };
    if (!text) return { ok: false, error: NO_ANSWER };
    console.warn(`[gitlabSource] glab api ${what}/${number} in ${project.path} failed: ${text}`);
    return { ok: false, error: `GitLab CLI couldn’t look up ${what === 'issues' ? '#' : '!'}${number}. Try again.` };
  }
  try {
    return { ok: true, value: JSON.parse(r.stdout) };
  } catch {
    return { ok: false, error: 'GitLab returned incomplete data. Try again.' };
  }
}

/**
 * Merge request `number` of `project`, as the GitHub provider's findPullRequest answers: `{ ok, number, title, url,
 * state, base, head, fork, own, checkout }` (`own`: an open branch of the project's own, worked on as itself; else a
 * copy, `mr/<n>`), else why not.
 * @param {Run} run
 * @param {string} cwd
 * @param {Project} project
 * @param {number} number
 */
async function findMergeRequest(run, cwd, project, number) {
  const missing = { ok: /** @type {const} */ (false), error: `${project.path} has no merge request !${number}.`, missing: project.path };
  const found = await lookUp(run, cwd, project, 'merge_requests', number, missing);
  if (!found.ok) return found;
  let mr;
  try {
    mr = mergeRequest(found.value, project);
  } catch {
    return { ok: false, error: 'GitLab returned incomplete merge request data. Try again.' };
  }
  if (mr.number !== number || !safeRef(mr.headRefName) || !safeRef(mr.baseRefName))
    return { ok: false, error: 'GitLab returned incomplete merge request data. Try again.' };
  const fork = mr.isCrossRepository;
  const own = !fork && mr.state === 'OPEN';
  return {
    ok: /** @type {const} */ (true),
    number,
    title: mr.title.slice(0, MAX_TITLE),
    url: mr.url,
    state: mr.state,
    base: mr.baseRefName,
    head: mr.headRefName,
    fork,
    own,
    checkout: own ? mr.headRefName : `mr/${number}`,
  };
}

/**
 * Issue `number` of `project`: `{ ok, kind: 'issue', number, title, url, state }`, with `context` (its text quoted for
 * the agent) when `withText`; else why not.
 * @param {Run} run
 * @param {string} cwd
 * @param {Project} project
 * @param {number} number
 * @param {boolean} withText
 */
async function findIssue(run, cwd, project, number, withText) {
  const missing = { ok: /** @type {const} */ (false), error: `${project.path} has no issue #${number}.`, missing: project.path };
  const found = await lookUp(run, cwd, project, 'issues', number, missing);
  if (!found.ok) return found;
  const issue = found.value;
  if (
    !record(issue) ||
    issue.iid !== number ||
    typeof issue.title !== 'string' ||
    typeof issue.web_url !== 'string' ||
    !Object.hasOwn(ISSUE_STATES, issue.state) ||
    (withText && issue.description !== null && typeof issue.description !== 'string')
  )
    return { ok: false, error: 'GitLab returned incomplete issue data. Try again.' };
  // a title is one line as GitLab shows it; nothing in it may break out of the line it is quoted on
  const title = prefixUnits(shown(issue.title).replace(/\s+/g, ' ').trim(), MAX_TITLE);
  const state = ISSUE_STATES[issue.state];
  const out = { ok: /** @type {const} */ (true), kind: /** @type {const} */ ('issue'), number, title, url: issue.web_url, state };
  if (!withText) return out;
  const intro = `This chat starts from GitLab issue #${number} in ${project.path} (${issue.web_url}), ${state.toLowerCase()}.`;
  return { ...out, context: quotedTask({ link: issue.web_url, intro, where: 'GitLab', title, body: issue.description ?? '' }) };
}

/**
 * The merge request or issue a parsed reference (shared/startRef.mjs) names in `cwd`'s origin project, or why not.
 * GitLab writes an issue `#12` and a merge request `!12`, in two series: `#12` is the issue, else the merge request.
 * @param {Run} run
 * @param {string} cwd
 * @param {{ number: number, repo: string | null, kind: 'pull' | 'issue' | null, host?: string | null }} ref
 */
async function findStartSource(run, cwd, ref) {
  const project = await originProject(run, cwd);
  if (!project) return { ok: false, error: NOT_GITLAB };
  const what = ref.kind === 'issue' ? 'issue' : 'merge request';
  if (ref.host && ref.host !== project.host) return { ok: false, error: `That ${what} is on ${ref.host}, not on ${project.host}.` };
  if (ref.repo && ref.repo !== project.path) return { ok: false, error: `That ${what} is in ${ref.repo}, not in ${project.path}.` };
  if (ref.kind === 'pull') return findMergeRequest(run, cwd, project, ref.number);
  const issue = await findIssue(run, cwd, project, ref.number, false);
  if (issue.ok || !('missing' in issue) || ref.kind === 'issue') return issue;
  const mr = await findMergeRequest(run, cwd, project, ref.number);
  return mr.ok || !('missing' in mr) ? mr : { ok: false, error: `${project.path} has no issue or merge request #${ref.number}.` };
}

/**
 * Find merge request `number` again and fetch its head: the project's own open branch into its remote-tracking ref,
 * any other one's head (GitLab keeps it as refs/merge-requests/<n>/head) into forkRef. No local branch is written.
 * @param {Run} run
 * @param {string} cwd
 * @param {unknown} number
 */
async function fetchPullRequest(run, cwd, number) {
  if (!Number.isSafeInteger(number) || /** @type {number} */ (number) < 1) return { ok: false, error: 'Invalid pull request number.' };
  const project = await originProject(run, cwd);
  if (!project) return { ok: false, error: NOT_GITLAB };
  const n = /** @type {number} */ (number);
  const mr = await findMergeRequest(run, cwd, project, n);
  if (!mr.ok) return mr;
  const spec = mr.own ? `+refs/heads/${mr.head}:refs/remotes/origin/${mr.head}` : `+refs/merge-requests/${n}/head:${forkRef(n)}`;
  const f = await run('git', ['fetch', '--no-tags', 'origin', spec], { cwd, timeout: FETCH_MS });
  if (!f.ok) {
    console.warn(`[gitlabSource] git fetch of merge request !${n} failed: ${f.stderr.trim()}`);
    return {
      ok: false,
      error: `Couldn’t fetch merge request !${n} from origin. Check the connection and that you can read the project, then try again.`,
    };
  }
  return mr;
}

/**
 * Issue `number` found again when the chat starts, with its text.
 * @param {Run} run
 * @param {string} cwd
 * @param {unknown} number
 */
async function fetchIssue(run, cwd, number) {
  if (!Number.isSafeInteger(number) || /** @type {number} */ (number) < 1) return { ok: false, error: 'Invalid issue number.' };
  const project = await originProject(run, cwd);
  if (!project) return { ok: false, error: NOT_GITLAB };
  return findIssue(run, cwd, project, /** @type {number} */ (number), true);
}

module.exports = { findStartSource, findMergeRequest, findIssue, fetchPullRequest, fetchIssue };
