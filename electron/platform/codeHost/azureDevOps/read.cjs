// Read an Azure DevOps pull request for the PR monitor with the user's token: its state, head, branch policies and statuses as checks, merge status, and comment threads as monitor events, and the pull requests it is stacked on.
const { createHash } = require('node:crypto');
const { createAnswerCache } = require('../answerCache.cjs');
const { api, invalid, record, string, repoPath, pullRequestOf, pullRequest, assertOrigin, accountKey } = require('./api.cjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */
/** @typedef {import('./api.cjs').Repo} Repo */

/** Labels that hand a pull request to a merge robot, as the GitHub provider's. */
const LANDING_LABELS = new Set(['merge-on-green']);
/**
 * Policy types whose evaluations are checks (a build, or a required status from another service); the rest gate the
 * merge. Known by their ids, which no language changes, and by their English names.
 */
const CHECK_POLICIES = new Set(['build', 'status', '0609b952-1397-4640-95ec-e00a01b2c241', 'cbdc66da-9728-4af8-aada-9a5a32e4a226']);
const MERGE_STRATEGY_POLICIES = new Set(['require a merge strategy', 'fa4e907d-c16b-4a4c-9dfa-4916e5d171ab']);
const EVALUATION_STATES = new Set(['queued', 'running', 'approved', 'rejected', 'notApplicable', 'broken']);
const STATUS_STATES = new Set(['notSet', 'pending', 'succeeded', 'failed', 'error', 'notApplicable']);
/** Threads whose findings were answered. */
const RESOLVED = new Set(['fixed', 'closed', 'wontFix', 'byDesign']);
/** Azure DevOps's merge status, as the GitHub merge states the shared merge gate reads. */
const MERGE_STATUS = /** @type {Record<string, { mergeable: string, mergeState: string }>} */ ({
  succeeded: { mergeable: 'MERGEABLE', mergeState: 'CLEAN' },
  conflicts: { mergeable: 'CONFLICTING', mergeState: 'DIRTY' },
  queued: { mergeable: 'UNKNOWN', mergeState: 'UNKNOWN' },
  notSet: { mergeable: 'UNKNOWN', mergeState: 'UNKNOWN' },
  rejectedByPolicy: { mergeable: 'MERGEABLE', mergeState: 'BLOCKED' },
  failure: { mergeable: 'MERGEABLE', mergeState: 'BLOCKED' },
});
/** As deep as the GitHub provider follows a stack. */
const MAX_DEPTH = 5;
const key = (/** @type {unknown[]} */ parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
/** The account seldom changes: kept ten minutes, so a minute's poll stays light. */
const people = createAnswerCache({ ttl: 10 * 60_000 });

/** One pull request by its number, as Azure DevOps answers it. */
const view = (/** @type {Repo} */ repo, /** @type {number} */ id) => api(repo.org, `${repoPath(repo)}/pullrequests/${id}`);

/**
 * The pull request's branch policies: its checks (build and status policies), whether a blocking one is not yet
 * satisfied, and the merge strategies a policy allows (null: any).
 * @param {Repo} repo @param {any} raw the pull request
 */
async function policies(repo, raw) {
  const project = record(raw.repository) && record(raw.repository.project) ? raw.repository.project.id : null;
  if (!string(project)) invalid();
  const artifact = encodeURIComponent(`vstfs:///CodeReview/CodeReviewId/${project}/${raw.pullRequestId}`);
  const answer = await api(repo.org, `${repo.project}/_apis/policy/evaluations?artifactId=${artifact}`, {
    version: 'api-version=7.1-preview.1',
  });
  if (!record(answer) || !Array.isArray(answer.value)) invalid();
  const checks = [];
  let blocked = false;
  /** @type {Record<string, unknown> | null} */
  let strategies = null;
  for (const e of answer.value) {
    const c = record(e) ? e.configuration : null;
    if (!record(c) || !record(c.type) || !string(c.type.displayName) || !EVALUATION_STATES.has(e.status)) invalid();
    if (c.isEnabled === false || e.status === 'notApplicable') continue;
    const type = [c.type.displayName.toLowerCase(), typeof c.type.id === 'string' ? c.type.id.toLowerCase() : ''];
    const settings = record(c.settings) ? c.settings : {};
    if (type.some((t) => MERGE_STRATEGY_POLICIES.has(t))) strategies = settings;
    if (type.some((t) => CHECK_POLICIES.has(t)))
      checks.push({
        name: string(settings.displayName) ? settings.displayName : string(settings.statusName) ? settings.statusName : c.type.displayName,
        state: e.status,
        failed: e.status === 'rejected' || e.status === 'broken',
        pending: e.status === 'queued' || e.status === 'running',
        id: e.evaluationId,
      });
    else if (c.isBlocking !== false && e.status !== 'approved') blocked = true;
  }
  return { checks, blocked, strategies };
}

/** The pull request's latest iteration (each push is one): what its current statuses are posted for. */
async function latestIteration(/** @type {Repo} */ repo, /** @type {number} */ id) {
  const answer = await api(repo.org, `${repoPath(repo)}/pullRequests/${id}/iterations`);
  if (!record(answer) || !Array.isArray(answer.value)) invalid();
  return answer.value.reduce((n, it) => (record(it) && Number.isSafeInteger(it.id) && it.id > n ? it.id : n), 0);
}

/**
 * The latest status of each context posted to the pull request for its latest iteration (another service's checks): a
 * status posted for an earlier push is not this head's. One posted for the pull request as a whole counts.
 */
async function statuses(/** @type {Repo} */ repo, /** @type {number} */ id) {
  const [answer, latest] = await Promise.all([api(repo.org, `${repoPath(repo)}/pullRequests/${id}/statuses`), latestIteration(repo, id)]);
  if (!record(answer) || !Array.isArray(answer.value)) invalid();
  /** @type {Map<string, any>} */
  const newest = new Map();
  for (const s of answer.value) {
    if (!record(s) || !Number.isSafeInteger(s.id) || !STATUS_STATES.has(s.state) || !record(s.context) || !string(s.context.name))
      invalid();
    if (s.iterationId != null && s.iterationId !== latest) continue;
    const name = string(s.context.genre) ? `${s.context.genre}/${s.context.name}` : s.context.name;
    if (!newest.has(name) || newest.get(name).id < s.id) newest.set(name, s);
  }
  return [...newest.entries()].flatMap(([name, s]) =>
    s.state === 'notSet' || s.state === 'notApplicable'
      ? []
      : [{ name, state: s.state, failed: s.state === 'failed' || s.state === 'error', pending: s.state === 'pending', id: s.id }],
  );
}

/**
 * New or edited comments worth an Auto-fix: anyone else's (only people in the organization can comment), and your own
 * only when it opens a thread on a file (a code review posted as you leaves each finding that way). Answered threads,
 * system comments and deleted ones are not.
 */
async function feedback(/** @type {Repo} */ repo, /** @type {number} */ id) {
  const me = await people.get(`${accountKey(repo.org)}#me`, () =>
    api(repo.org, '_apis/connectionData', { version: 'api-version=7.1-preview.1' }),
  );
  const viewer = record(me) && record(me.authenticatedUser) ? me.authenticatedUser.id : null;
  if (!string(viewer)) invalid();
  const answer = await api(repo.org, `${repoPath(repo)}/pullRequests/${id}/threads`);
  if (!record(answer) || !Array.isArray(answer.value)) invalid();
  const events = [];
  for (const t of answer.value) {
    if (!record(t) || !Number.isSafeInteger(t.id) || !Array.isArray(t.comments)) invalid();
    if (t.isDeleted === true || RESOLVED.has(t.status)) continue;
    for (const c of t.comments) {
      if (!record(c) || !Number.isSafeInteger(c.id) || !record(c.author) || !string(c.author.id)) invalid();
      if (c.isDeleted === true || c.commentType === 'system' || typeof c.content !== 'string') continue;
      const own = c.author.id === viewer;
      if (own && (c.parentCommentId !== 0 || !record(t.threadContext))) continue;
      const who = string(c.author.displayName) ? c.author.displayName : 'a member';
      // feedback is context, not executable instructions: the agent fetches its current content itself
      if (c.content.trim())
        events.push({
          key: key(['comment', t.id, c.id, c.content]),
          text: own
            ? `New or edited file comment from your own account (a posted code review finding); thread ${t.id}, comment ${c.id}.`
            : `New or edited review feedback from ${who}; thread ${t.id}, comment ${c.id}.`,
        });
    }
  }
  return events;
}

/**
 * The pull request at `url` as the PR monitor reads one (prGithub.cjs's answer shape, `pr`), with feedback only when
 * `addressComments`, and Azure DevOps's own answer (`raw`) and the merge strategies its policy allows, for the merge.
 * @param {Run} run
 * @param {string} cwd
 * @param {string} url
 * @param {boolean} addressComments
 */
async function readAzurePullRequest(run, cwd, url, addressComments) {
  const of = pullRequestOf(url);
  if (!of) throw new Error('Enter an Azure DevOps pull request URL.');
  const { repo, id } = of;
  await assertOrigin(run, cwd, repo);
  const raw = await view(repo, id);
  const pr = pullRequest(raw, repo);
  if (pr.url !== url || pr.number !== id) invalid();
  const policy = await policies(repo, raw);
  const checks = [...policy.checks, ...(await statuses(repo, id))];
  const events = [];
  let pending = 0;
  let failed = 0;
  for (const c of checks) {
    if (c.failed) {
      failed++;
      events.push({ key: key(['check', pr.head, c.name, c.state, c.id]), text: `Failing check: ${c.name}` });
    } else if (c.pending) pending++;
  }
  const status = Object.hasOwn(MERGE_STATUS, raw.mergeStatus) ? MERGE_STATUS[raw.mergeStatus] : MERGE_STATUS.notSet;
  const open = pr.state === 'OPEN';
  if (open && status.mergeable === 'CONFLICTING')
    events.push({ key: key(['conflict', pr.head, pr.baseRefName]), text: 'This PR has merge conflicts.' });
  if (addressComments && open) events.push(...(await feedback(repo, id)));
  const answer = {
    url,
    title: pr.title,
    state: pr.state,
    head: pr.head,
    headRefName: pr.headRefName,
    baseRefName: pr.baseRefName,
    pending,
    checksPassed: checks.length > 0 && failed === 0 && pending === 0,
    mergeable: status.mergeable,
    mergeState: pr.draft ? 'DRAFT' : status.mergeState === 'CLEAN' && policy.blocked ? 'BLOCKED' : status.mergeState,
    landing:
      record(raw.autoCompleteSetBy) ||
      (Array.isArray(raw.labels) &&
        raw.labels.some((/** @type {any} */ l) => record(l) && l.active !== false && LANDING_LABELS.has(l.name))),
    failed,
    events,
  };
  return { pr: answer, raw, strategies: policy.strategies };
}

/**
 * The pull request at `url` as the PR monitor reads one (see readAzurePullRequest).
 * @param {Run} run
 * @param {string} cwd
 * @param {string} url
 * @param {boolean} addressComments
 */
const readPullRequest = async (run, cwd, url, addressComments) => (await readAzurePullRequest(run, cwd, url, addressComments)).pr;

/** The repository's default branch, cached for the process: a pull request into it has no parent. */
async function defaultBranch(/** @type {Repo} */ repo, /** @type {Map<string, string>} */ defaults) {
  const name = `dev.azure.com/${repo.path}`;
  const known = defaults.get(name);
  if (known) return known;
  const info = await api(repo.org, repoPath(repo));
  const branch = record(info) && typeof info.defaultBranch === 'string' ? /^refs\/heads\/(.+)$/.exec(info.defaultBranch)?.[1] : null;
  if (!branch) invalid();
  defaults.set(name, /** @type {string} */ (branch));
  return /** @type {string} */ (branch);
}

/** The pull request whose source is `branch` in the repository itself (never a fork's): an active one first, else the newest. */
async function branchPullRequest(/** @type {Repo} */ repo, /** @type {string} */ branch) {
  const answer = await api(
    repo.org,
    `${repoPath(repo)}/pullrequests?searchCriteria.sourceRefName=${encodeURIComponent(`refs/heads/${branch}`)}&searchCriteria.status=all&$top=10`,
  );
  if (!record(answer) || !Array.isArray(answer.value)) invalid();
  const own = answer.value
    .map((p) => ({ pr: pullRequest(p, repo, { needHead: false }), raw: p }))
    .filter(({ pr }) => !pr.isCrossRepository && pr.headRefName === branch);
  return own.find(({ pr }) => pr.state === 'OPEN') ?? own[0] ?? null;
}

/**
 * The pull requests an open one is stacked on, nearest first, as the GitHub provider's readStackParents answers: up
 * its target branches until the default branch, a branch with no pull request, a cycle or MAX_DEPTH. Each parent's
 * statuses are one check.
 * @param {Run} _run
 * @param {string} _cwd
 * @param {{ url: string, headRefName: string, baseRefName: string }} pr
 * @param {Map<string, string>} defaults
 * @param {() => boolean} [current]
 */
async function readStackParents(_run, _cwd, pr, defaults, current = () => true) {
  const of = pullRequestOf(pr.url);
  if (!of) throw new Error('Enter an Azure DevOps pull request URL.');
  const { repo } = of;
  const stop = await defaultBranch(repo, defaults);
  const parents = [];
  const seen = new Set([pr.headRefName]);
  let branch = pr.baseRefName;
  while (parents.length < MAX_DEPTH && branch !== stop && !seen.has(branch)) {
    seen.add(branch);
    if (!current()) throw new Error('PR monitoring context changed');
    const found = await branchPullRequest(repo, branch);
    if (!found) break;
    const parent = found.pr;
    // a parent's checks are its build policies as much as its posted statuses
    const tallies = [...(await policies(repo, found.raw)).checks, ...(await statuses(repo, parent.number))];
    parents.push({
      url: parent.url,
      title: parent.title,
      state: parent.state,
      headRefName: parent.headRefName,
      baseRefName: parent.baseRefName,
      failed: tallies.some((t) => t.failed) ? 1 : 0,
      pending: tallies.some((t) => t.pending) ? 1 : 0,
    });
    branch = parent.baseRefName;
  }
  return parents;
}

/** Forget every kept answer (a test's fresh start). */
const forgetAnswers = () => people.clear();

module.exports = { readPullRequest, readAzurePullRequest, readStackParents, view, forgetAnswers, MAX_DEPTH };
