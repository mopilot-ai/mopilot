// GitLab CLI access for the GitLab provider: bounded `glab api` calls by argv, a project's identity from a remote or a merge request's link, merge request validation, and glab's failures in words for the window.
const { gitlabMergeRequestUrl, isGitlabHost, pullRequestParts } = require('../../../../shared/pullRequest.mjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */
/** @typedef {{ host: string, path: string }} Project a GitLab project: its host and whole path (groups, subgroups, name), lowercased */

const GLAB_MS = 30_000;
const PER_PAGE = 100;
const MAX_MESSAGE = 400;
const SIGN_IN = 'GitLab CLI is not signed in. Run `glab auth login` in a terminal, then try again.';
/** A command that failed without a word: killed at its time limit, or not installed. Never taken for a sign-in problem. */
const NO_ANSWER = 'GitLab CLI did not answer: it timed out or is not installed.';
const NOT_GITLAB = 'This folder’s origin is not a GitLab project.';
const INCOMPLETE = 'GitLab returned incomplete merge request data. Refresh to retry.';
/** glab's and GitLab's own words for "not signed in". */
const signInProblem = (/** @type {string} */ text) =>
  /glab auth login|401 unauthorized|\(HTTP 401\)|not authenticated|no token found|invalid_token|token (was revoked|has expired)|authentication (failed|required)/i.test(
    text,
  );
const notFound = (/** @type {string} */ text) => /404 not found|\(HTTP 404\)|404 project not found/i.test(text);
const forbidden = (/** @type {string} */ text) => /403 forbidden|\(HTTP 403\)/i.test(text);
const brief = (/** @type {string} */ text, /** @type {string} */ fallback) => text.trim().slice(0, MAX_MESSAGE) || fallback;
const record = (/** @type {unknown} */ v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const string = (/** @type {unknown} */ v) => typeof v === 'string' && v.length > 0;
const count = (/** @type {unknown} */ v) => Number.isSafeInteger(v) && /** @type {number} */ (v) > 0;
function invalid() {
  throw new Error(INCOMPLETE);
}

/** What glab said when it failed: its error line and the response body it printed. */
const said = (/** @type {{ stdout: string, stderr: string }} */ r) => `${r.stderr}\n${r.stdout}`.trim();

/** A failed call's words as an error: the sign-in sentence for a sign-in problem, else glab's own (cut short). */
function failure(/** @type {{ stdout: string, stderr: string }} */ r) {
  const text = said(r);
  const error = new Error(signInProblem(text) ? SIGN_IN : brief(text, NO_ANSWER));
  /** @type {any} */ (error).glab = text;
  return error;
}

/** A project's id in a REST path: its whole path, URL-encoded. */
const projectId = (/** @type {Project} */ p) => `projects/${encodeURIComponent(p.path)}`;

/**
 * One `glab api` call against `project`'s host: argv only, bounded. `fields` are raw string fields, `typed` are glab's
 * typed ones (true, false and numbers as JSON).
 * @param {Run} run
 * @param {string} cwd
 * @param {Project} project
 * @param {string} endpoint
 * @param {{ method?: string, fields?: Record<string, string>, typed?: Record<string, string>, timeout?: number }} [o]
 */
function call(run, cwd, project, endpoint, { method, fields = {}, typed = {}, timeout = GLAB_MS } = {}) {
  const args = ['api', endpoint, '--hostname', project.host, ...(method ? ['--method', method] : [])];
  for (const [k, v] of Object.entries(fields)) args.push('--raw-field', `${k}=${v}`);
  for (const [k, v] of Object.entries(typed)) args.push('--field', `${k}=${v}`);
  return run('glab', args, { cwd, timeout });
}

/** One call's JSON answer; a failure rejects with its words (see failure). */
async function api(/** @type {Run} */ run, cwd, /** @type {Project} */ project, /** @type {string} */ endpoint, o = {}) {
  const r = await call(run, cwd, project, endpoint, o);
  if (!r.ok) throw failure(r);
  try {
    return JSON.parse(r.stdout);
  } catch {
    return invalid();
  }
}

/**
 * Every item of a list endpoint, page by page, up to `limit` items: a list that does not end by then rejects, since a
 * part of it is not an answer.
 * @param {Run} run
 * @param {string} cwd
 * @param {Project} project
 * @param {string} endpoint with its own query, if any
 * @param {number} [limit]
 */
async function pages(run, cwd, project, endpoint, limit = 1000) {
  const out = [];
  const join = endpoint.includes('?') ? '&' : '?';
  for (let page = 1; out.length < limit; page++) {
    const list = await api(run, cwd, project, `${endpoint}${join}per_page=${PER_PAGE}&page=${page}`);
    if (!Array.isArray(list)) invalid();
    out.push(...list);
    if (list.length < PER_PAGE) return out;
  }
  throw new Error('GitLab returned more than MoPilot reads at once. Refresh to retry.');
}

/**
 * A git remote's GitLab project (https, ssh or scp-like), else null.
 * @param {unknown} remote
 * @returns {Project | null}
 */
function projectOfRemote(remote) {
  if (typeof remote !== 'string') return null;
  const text = remote.trim();
  const m =
    /^(?:https?|ssh|git\+ssh):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/i.exec(text) ??
    /^(?:[\w.-]+@)?([\w.-]+\.[\w-]+):(?!\/\/)(.+?)(?:\.git)?\/?$/.exec(text);
  if (!m) return null;
  const host = m[1].toLowerCase();
  const path = m[2].toLowerCase();
  return isGitlabHost(host) && /^(?:[a-z0-9_][\w.-]*\/){1,20}[a-z0-9_][\w.-]*$/.test(path) ? { host, path } : null;
}

/**
 * `cwd`'s origin as a GitLab project, else null.
 * @param {Run} run
 * @param {string} cwd
 */
async function originProject(run, cwd) {
  const r = await run('git', ['remote', 'get-url', 'origin'], { cwd, timeout: 10_000 });
  return r.ok ? projectOfRemote(r.stdout) : null;
}

/**
 * Refuse a merge request on a host other than `cwd`'s GitLab origin's: a link names its own host, and glab is never
 * sent to one the chat's folder does not come from.
 * @param {Run} run
 * @param {string} cwd
 * @param {Project} project
 */
async function assertOriginHost(run, cwd, project) {
  const origin = await originProject(run, cwd);
  if (origin?.host !== project.host)
    throw new Error(
      `This chat’s folder is not a GitLab project on ${project.host}. Open the merge request from a folder cloned from there.`,
    );
}

/**
 * A canonical merge request link's project and number, else null.
 * @param {unknown} url
 * @returns {{ project: Project, iid: number } | null}
 */
function mergeRequestOf(url) {
  if (typeof url !== 'string' || gitlabMergeRequestUrl(url) !== url) return null;
  const parts = /** @type {NonNullable<ReturnType<typeof pullRequestParts>>} */ (pullRequestParts(url));
  return { project: { host: parts.host, path: parts.repo }, iid: parts.number };
}

const STATES = /** @type {Record<string, string>} */ ({ opened: 'OPEN', merged: 'MERGED', closed: 'CLOSED', locked: 'CLOSED' });

/**
 * A merge request as GitLab's REST API answers it, validated and named as the GitHub provider names a pull request:
 * `{ url, number, title, state, headRefName, baseRefName, isCrossRepository }`. Anything else is incomplete data.
 * @param {any} mr
 * @param {Project} project the project it was read from: on its host (its path may be newer, after a move)
 */
function mergeRequest(mr, project) {
  const url = record(mr) ? gitlabMergeRequestUrl(mr.web_url) : null;
  const of = mergeRequestOf(url);
  if (
    !of ||
    of.project.host !== project.host ||
    of.iid !== mr.iid ||
    !string(mr.title) ||
    !Object.hasOwn(STATES, mr.state) ||
    !string(mr.source_branch) ||
    !string(mr.target_branch) ||
    !count(mr.source_project_id) ||
    !count(mr.target_project_id)
  )
    invalid();
  return {
    url: /** @type {string} */ (url),
    number: /** @type {number} */ (mr.iid),
    title: /** @type {string} */ (mr.title),
    state: STATES[mr.state],
    headRefName: /** @type {string} */ (mr.source_branch),
    baseRefName: /** @type {string} */ (mr.target_branch),
    isCrossRepository: mr.source_project_id !== mr.target_project_id,
  };
}

/** Pipeline states, as GitLab names them, that failed or are still to finish. */
const FAILED_PIPELINE = new Set(['failed', 'canceled']);
const PENDING_PIPELINE = new Set([
  'created',
  'waiting_for_resource',
  'preparing',
  'pending',
  'running',
  'scheduled',
  'waiting_for_callback',
  'canceling',
]);

module.exports = {
  api,
  call,
  pages,
  failure,
  said,
  invalid,
  record,
  string,
  brief,
  projectId,
  projectOfRemote,
  originProject,
  assertOriginHost,
  mergeRequestOf,
  mergeRequest,
  signInProblem,
  notFound,
  forbidden,
  FAILED_PIPELINE,
  PENDING_PIPELINE,
  SIGN_IN,
  NO_ANSWER,
  NOT_GITLAB,
  GLAB_MS,
};
