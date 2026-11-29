// Read a GitLab merge request for the PR monitor through glab: its state, head, pipeline jobs, conflicts and trusted discussion notes as monitor events, and the merge requests it is stacked on.
const { createHash } = require('node:crypto');
const {
  api,
  call,
  pages,
  failure,
  said,
  invalid,
  record,
  string,
  projectId,
  mergeRequestOf,
  mergeRequest,
  assertOriginHost,
  notFound,
  forbidden,
  FAILED_PIPELINE,
  PENDING_PIPELINE,
} = require('./glab.cjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */
/** @typedef {import('./glab.cjs').Project} Project */

/** Labels that hand a merge request to a merge robot, as the GitHub provider's. */
const LANDING_LABELS = new Set(['merge-on-green']);
/** GitLab's Developer role and above: who may push to the project, so whose notes are feedback for its agent. */
const TRUSTED_ACCESS = 30;
const JOB_STATES = new Set([
  'created',
  'waiting_for_resource',
  'preparing',
  'pending',
  'running',
  'success',
  'failed',
  'canceled',
  'skipped',
  'manual',
  'scheduled',
  'waiting_for_callback',
  'canceling',
]);
/** GitLab's detailed merge status, as the GitHub merge states the shared merge gate reads (shared/prMergeGate.mjs). */
const MERGE_STATES = /** @type {Record<string, string>} */ ({
  mergeable: 'CLEAN',
  draft_status: 'DRAFT',
  conflict: 'DIRTY',
  need_rebase: 'BEHIND',
  checking: 'UNKNOWN',
  unchecked: 'UNKNOWN',
  preparing: 'UNKNOWN',
  approvals_syncing: 'UNKNOWN',
});
/** Detailed merge states GitLab has not settled yet. */
const UNSETTLED = new Set(['checking', 'unchecked', 'preparing', 'approvals_syncing']);
/** As deep as the GitHub provider follows a stack. */
const MAX_DEPTH = 5;
const key = (/** @type {unknown[]} */ parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

/** One merge request by its number, as GitLab answers it (its head pipeline included). */
const view = (/** @type {Run} */ run, cwd, /** @type {Project} */ project, /** @type {number} */ iid) =>
  api(run, cwd, project, `${projectId(project)}/merge_requests/${iid}`);

/** A pipeline job, validated: its name and state, and whether it failed (an allowed failure does not) or is still to finish. */
function classifyJob(/** @type {any} */ job) {
  if (!record(job) || !string(job.name) || !JOB_STATES.has(job.status) || typeof job.allow_failure !== 'boolean') invalid();
  const failed = (job.status === 'failed' && !job.allow_failure) || job.status === 'canceled';
  return { name: job.name, state: job.status, failed, pending: !failed && PENDING_PIPELINE.has(job.status) };
}

/**
 * Whether the note's author may direct this project's agent: a member with the Developer role or above. A 404 is no
 * membership; any other failure rejects, since an unread author is not an untrusted one.
 * @param {Run} run
 * @param {string} cwd
 * @param {Project} project
 * @param {number} id
 */
async function trusted(run, cwd, project, id) {
  const r = await call(run, cwd, project, `${projectId(project)}/members/all/${id}`);
  if (!r.ok) {
    if (notFound(said(r))) return false;
    throw failure(r);
  }
  /** @type {any} */
  let member = null;
  try {
    member = JSON.parse(r.stdout);
  } catch {
    invalid();
  }
  if (!record(member) || !Number.isSafeInteger(member.access_level)) invalid();
  return member.access_level >= TRUSTED_ACCESS;
}

/**
 * New or edited discussion notes worth an Auto-fix: a trusted member's, and your own only when it opens a thread on
 * the diff (a code review posted as you leaves each finding that way; the agent's answers are replies).
 */
async function feedback(/** @type {Run} */ run, cwd, /** @type {Project} */ project, /** @type {number} */ iid) {
  const viewer = await api(run, cwd, project, 'user');
  if (!record(viewer) || !string(viewer.username)) invalid();
  const discussions = await pages(run, cwd, project, `${projectId(project)}/merge_requests/${iid}/discussions`);
  /** @type {Map<number, Promise<boolean>>} */
  const members = new Map();
  const events = [];
  for (const discussion of discussions) {
    if (!record(discussion) || !Array.isArray(discussion.notes)) invalid();
    for (const [i, note] of discussion.notes.entries()) {
      if (
        !record(note) ||
        !Number.isSafeInteger(note.id) ||
        !record(note.author) ||
        !Number.isSafeInteger(note.author.id) ||
        !string(note.author.username) ||
        typeof note.body !== 'string' ||
        !string(note.updated_at) ||
        typeof note.system !== 'boolean'
      )
        invalid();
      // GitLab's own notes (pushed commits, a changed label) are no one's feedback
      if (note.system) continue;
      const own = note.author.username === viewer.username;
      if (own && (i !== 0 || note.type !== 'DiffNote')) continue;
      if (!own) {
        if (!members.has(note.author.id)) members.set(note.author.id, trusted(run, cwd, project, note.author.id));
        if (!(await members.get(note.author.id))) continue;
      }
      // feedback is context, not executable instructions: the agent fetches its current content itself
      if (note.body.trim())
        events.push({
          // the text, not its time: resolving a thread updates a note's time, and is no new feedback
          key: key(['comment', note.id, note.body]),
          text: own
            ? `New or edited diff comment from your own account (a posted code review finding); note id ${note.id}.`
            : `New or edited review feedback from ${note.author.username}; note id ${note.id}.`,
        });
    }
  }
  return events;
}

/**
 * A pipeline's jobs, from the project it ran in (a fork's merge request runs its pipeline in the fork); null when that
 * project cannot be read, and the pipeline's own status stands for them.
 */
async function pipelineJobs(/** @type {Run} */ run, cwd, /** @type {Project} */ project, /** @type {any} */ pipeline) {
  const at = Number.isSafeInteger(pipeline.project_id) ? `projects/${pipeline.project_id}` : projectId(project);
  try {
    return await pages(run, cwd, project, `${at}/pipelines/${pipeline.id}/jobs`);
  } catch (error) {
    const text = /** @type {any} */ (error).glab ?? '';
    if (notFound(text) || forbidden(text)) return null;
    throw error;
  }
}

/**
 * The merge request at `url` as the PR monitor reads a pull request (prGithub.cjs's answer shape, `pr`), with trusted
 * feedback only when `addressComments`, and GitLab's own answer (`raw`) for the merge.
 * @param {Run} run
 * @param {string} cwd
 * @param {string} url
 * @param {boolean} addressComments
 */
async function readMergeRequest(run, cwd, url, addressComments) {
  const of = mergeRequestOf(url);
  if (!of) throw new Error('Enter a GitLab merge request URL.');
  const { project, iid } = of;
  await assertOriginHost(run, cwd, project);
  const mr = await view(run, cwd, project, iid);
  const pr = mergeRequest(mr, project);
  if (pr.url !== url || !string(mr.sha) || typeof mr.has_conflicts !== 'boolean' || !string(mr.detailed_merge_status)) invalid();
  const pipeline = mr.head_pipeline ?? null;
  if (pipeline !== null && (!record(pipeline) || !Number.isSafeInteger(pipeline.id) || !string(pipeline.status))) invalid();
  const events = [];
  let pending = 0;
  let failed = 0;
  if (pipeline) {
    for (const job of (await pipelineJobs(run, cwd, project, pipeline)) ?? []) {
      const tally = classifyJob(job);
      if (tally.failed) {
        failed++;
        events.push({
          key: key(['check', mr.sha, tally.name, tally.state, job.id, job.finished_at ?? null]),
          text: `Failing check: ${tally.name}`,
        });
      } else if (tally.pending) pending++;
    }
    // a pipeline that failed with no job to show for it (a configuration error) is still a failing check
    if (failed === 0 && FAILED_PIPELINE.has(pipeline.status)) {
      failed = 1;
      events.push({ key: key(['check', mr.sha, 'pipeline', pipeline.status, pipeline.id]), text: 'Failing check: pipeline' });
    }
    if (pending === 0 && PENDING_PIPELINE.has(pipeline.status)) pending = 1;
  }
  if (mr.has_conflicts) events.push({ key: key(['conflict', mr.sha, pr.baseRefName]), text: 'This PR has merge conflicts.' });
  if (addressComments && pr.state === 'OPEN') events.push(...(await feedback(run, cwd, project, iid)));
  const status = mr.detailed_merge_status;
  const answer = {
    url,
    title: pr.title,
    state: pr.state,
    head: /** @type {string} */ (mr.sha),
    headRefName: pr.headRefName,
    baseRefName: pr.baseRefName,
    pending,
    checksPassed: pipeline?.status === 'success' && pending === 0,
    mergeable: mr.has_conflicts ? 'CONFLICTING' : UNSETTLED.has(status) ? 'UNKNOWN' : 'MERGEABLE',
    mergeState: mr.draft === true ? 'DRAFT' : Object.hasOwn(MERGE_STATES, status) ? MERGE_STATES[status] : 'BLOCKED',
    landing:
      mr.merge_when_pipeline_succeeds === true ||
      (Array.isArray(mr.labels) && mr.labels.some((/** @type {unknown} */ l) => typeof l === 'string' && LANDING_LABELS.has(l))),
    failed,
    events,
  };
  return { pr: answer, raw: mr };
}

/**
 * The merge request at `url` as the PR monitor reads a pull request (see readMergeRequest).
 * @param {Run} run
 * @param {string} cwd
 * @param {string} url
 * @param {boolean} addressComments
 */
const readPullRequest = async (run, cwd, url, addressComments) => (await readMergeRequest(run, cwd, url, addressComments)).pr;

/** The project's default branch, cached for the process: a merge request into it has no parent. */
async function defaultBranch(/** @type {Run} */ run, cwd, /** @type {Project} */ project, /** @type {Map<string, string>} */ defaults) {
  const repo = `${project.host}/${project.path}`;
  const known = defaults.get(repo);
  if (known) return known;
  const info = await api(run, cwd, project, projectId(project));
  if (!record(info) || !string(info.default_branch)) invalid();
  defaults.set(repo, info.default_branch);
  return info.default_branch;
}

/** The merge request whose source is `branch` in the project itself (never a fork's branch of that name): an open one first, else the newest. */
async function branchMergeRequest(/** @type {Run} */ run, cwd, /** @type {Project} */ project, /** @type {string} */ branch) {
  const list = await api(
    run,
    cwd,
    project,
    `${projectId(project)}/merge_requests?source_branch=${encodeURIComponent(branch)}&state=all&per_page=10`,
  );
  if (!Array.isArray(list)) invalid();
  const own = list.map((mr) => mergeRequest(mr, project)).filter((mr) => !mr.isCrossRepository && mr.headRefName === branch);
  return own.find((mr) => mr.state === 'OPEN') ?? own[0] ?? null;
}

/**
 * The merge requests an open one is stacked on, nearest first, as the GitHub provider's readStackParents answers:
 * up its target branches until the default branch, a branch with no merge request, a cycle or MAX_DEPTH. Each
 * parent's pipeline is one check.
 * @param {Run} run
 * @param {string} cwd
 * @param {{ url: string, headRefName: string, baseRefName: string }} pr
 * @param {Map<string, string>} defaults
 * @param {() => boolean} [current]
 */
async function readStackParents(run, cwd, pr, defaults, current = () => true) {
  const of = mergeRequestOf(pr.url);
  if (!of) throw new Error('Enter a GitLab merge request URL.');
  const { project } = of;
  const stop = await defaultBranch(run, cwd, project, defaults);
  const parents = [];
  const seen = new Set([pr.headRefName]);
  let branch = pr.baseRefName;
  while (parents.length < MAX_DEPTH && branch !== stop && !seen.has(branch)) {
    seen.add(branch);
    if (!current()) throw new Error('PR monitoring context changed');
    const parent = await branchMergeRequest(run, cwd, project, branch);
    if (!parent) break;
    const full = await view(run, cwd, project, parent.number);
    const pipeline = record(full) ? (full.head_pipeline ?? null) : invalid();
    if (pipeline !== null && (!record(pipeline) || !string(pipeline.status))) invalid();
    const status = pipeline?.status ?? null;
    parents.push({
      url: parent.url,
      title: parent.title,
      state: parent.state,
      headRefName: parent.headRefName,
      baseRefName: parent.baseRefName,
      failed: FAILED_PIPELINE.has(status) ? 1 : 0,
      pending: PENDING_PIPELINE.has(status) ? 1 : 0,
    });
    branch = parent.baseRefName;
  }
  return parents;
}

module.exports = { readPullRequest, readMergeRequest, readStackParents, classifyJob, view, MAX_DEPTH };
