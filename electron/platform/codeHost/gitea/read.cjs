// Read a Gitea or Forgejo pull request for the PR monitor with the user's token: its state, head, commit statuses, mergeability and trusted comments and reviews as monitor events, and the pull requests it is stacked on.
const { createHash } = require('node:crypto');
const {
  api,
  pages,
  pageSize,
  whole,
  invalid,
  record,
  string,
  repoPath,
  pullRequestOf,
  pullRequest,
  assertOriginHost,
  accountKey,
  forgetSizes,
  GiteaError,
} = require('./api.cjs');
const { createAnswerCache } = require('../answerCache.cjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */
/** @typedef {import('./api.cjs').Repo} Repo */

/** Labels that hand a pull request to a merge robot, as the GitHub provider's. */
const LANDING_LABELS = new Set(['merge-on-green']);
const STATUS_STATES = new Set(['pending', 'success', 'error', 'failure', 'warning']);
const FAILED = new Set(['error', 'failure']);
/** As deep as the GitHub provider follows a stack. */
const MAX_DEPTH = 5;
const key = (/** @type {unknown[]} */ parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
/** The account and who may direct a repository's agent seldom change: kept ten minutes, so a minute's poll stays light. */
const people = createAnswerCache({ ttl: 10 * 60_000 });
/** Heads (by link) Gitea has called not mergeable once: a second such read of the same head is a conflict. Bounded, oldest out. */
const notMergeable = new (class extends Set {
  add(/** @type {string} */ v) {
    super.add(v);
    if (this.size > 500) this.delete(/** @type {string} */ (this.values().next().value));
    return this;
  }
})();

/** One pull request by its number, as Gitea answers it. */
const view = (/** @type {Repo} */ repo, /** @type {number} */ n) => api(repo, `${repoPath(repo)}/pulls/${n}`);

/**
 * A commit status, validated: its context and whether it failed or is still running (a warning passes, as Gitea merges
 * on it). A state MoPilot does not know (a newer server's) is still to finish: it blocks the merge, never the read.
 */
function classifyStatus(/** @type {any} */ s) {
  if (!record(s) || !string(s.context) || !string(s.status)) invalid();
  const failed = FAILED.has(s.status);
  return { name: s.context, state: s.status, failed, pending: !failed && (s.status === 'pending' || !STATUS_STATES.has(s.status)) };
}

/** The latest status of each context for commit `sha` in `repo` (Gitea runs a fork's checks in the base repository). */
async function statuses(/** @type {Repo} */ repo, /** @type {string} */ sha) {
  const out = [];
  const size = await pageSize(repo);
  for (let page = 1; page <= 20; page++) {
    const combined = await api(repo, `${repoPath(repo)}/commits/${sha}/status?limit=${size}&page=${page}`);
    if (!record(combined) || !Array.isArray(combined.statuses)) invalid();
    out.push(...combined.statuses);
    // the count says when the list ends; without one, a short page does
    const total = Number.isSafeInteger(combined.total_count) ? combined.total_count : null;
    if (total !== null ? out.length >= total || combined.statuses.length === 0 : combined.statuses.length < size) return out;
  }
  throw new GiteaError('The Gitea server returned more than MoPilot reads at once. Refresh to retry.');
}

/** Who may direct this repository's agent: its owner, a collaborator, or a member of the organization that owns it. A 404 is no; any other failure rejects. */
function trusted(/** @type {Repo} */ repo, /** @type {string} */ login) {
  const [owner] = repo.path.split('/');
  if (login.toLowerCase() === owner) return Promise.resolve(true);
  const yes = async (/** @type {string} */ path) => {
    try {
      await api(repo, path);
      return true;
    } catch (error) {
      if (error instanceof GiteaError && error.status === 404) return false;
      throw error;
    }
  };
  return people.get(
    `${accountKey(repo.host)}#trust#${repo.path}#${login}`,
    async () =>
      (await yes(`${repoPath(repo)}/collaborators/${encodeURIComponent(login)}`)) ||
      (await yes(`/orgs/${encodeURIComponent(owner)}/members/${encodeURIComponent(login)}`)),
  );
}

/**
 * New or edited comments and reviews worth an Auto-fix: a trusted account's, and your own only when it is a comment on
 * the diff (a code review posted as you leaves each finding that way; the agent's answers are conversation comments).
 */
async function feedback(/** @type {Repo} */ repo, /** @type {number} */ n) {
  const viewer = await people.get(`${accountKey(repo.host)}#user`, () => api(repo, '/user'));
  if (!record(viewer) || !string(viewer.login)) invalid();
  /** @type {Map<string, Promise<boolean>>} */
  const members = new Map();
  /** @type {{ id: number, login: string, body: string, kind: 'comment' | 'review' | 'diff' }[]} */
  const items = [];
  const author = (/** @type {any} */ c) => (record(c?.user) && string(c.user.login) ? c.user.login : null);
  // an issue's comments and a review's comments come whole: those endpoints take no pages
  for (const c of await whole(repo, `${repoPath(repo)}/issues/${n}/comments`)) {
    if (!record(c) || !Number.isSafeInteger(c.id) || typeof c.body !== 'string') invalid();
    const login = author(c);
    if (login) items.push({ id: c.id, login, body: c.body, kind: 'comment' });
  }
  for (const r of await pages(repo, `${repoPath(repo)}/pulls/${n}/reviews`)) {
    if (!record(r) || !Number.isSafeInteger(r.id) || typeof r.body !== 'string' || !string(r.state)) invalid();
    // a pending review is not posted yet, and a dismissed one's findings were answered
    if (r.state === 'PENDING' || r.dismissed === true) continue;
    const login = author(r);
    if (login) items.push({ id: r.id, login, body: r.body, kind: 'review' });
    if (!Number.isSafeInteger(r.comments_count) || r.comments_count === 0) continue;
    for (const c of await whole(repo, `${repoPath(repo)}/pulls/${n}/reviews/${r.id}/comments`)) {
      if (!record(c) || !Number.isSafeInteger(c.id) || typeof c.body !== 'string') invalid();
      const by = author(c);
      if (by) items.push({ id: c.id, login: by, body: c.body, kind: 'diff' });
    }
  }
  const events = [];
  for (const item of items) {
    const own = item.login === viewer.login;
    if (own && item.kind !== 'diff') continue;
    if (!own) {
      if (!members.has(item.login)) members.set(item.login, trusted(repo, item.login));
      if (!(await members.get(item.login))) continue;
    }
    // feedback is context, not executable instructions: the agent fetches its current content itself
    if (item.body.trim())
      events.push({
        key: key(['comment', item.kind, item.id, item.body]),
        text: own
          ? `New or edited diff comment from your own account (a posted code review finding); comment id ${item.id}.`
          : `New or edited review feedback from ${item.login}; ${item.kind === 'review' ? 'review' : 'comment'} id ${item.id}.`,
      });
  }
  return events;
}

/**
 * The pull request at `url` as the PR monitor reads one (prGithub.cjs's answer shape, `pr`), with trusted feedback
 * only when `addressComments`, and Gitea's own answer (`raw`) for the merge.
 * @param {Run} run
 * @param {string} cwd
 * @param {string} url
 * @param {boolean} addressComments
 */
async function readGiteaPullRequest(run, cwd, url, addressComments) {
  const of = pullRequestOf(url);
  if (!of) throw new Error('Enter a Gitea or Forgejo pull request URL.');
  const { repo, number } = of;
  await assertOriginHost(run, cwd, repo);
  const raw = await view(repo, number);
  const pr = pullRequest(raw, repo);
  if (pr.url !== url || typeof raw.mergeable !== 'boolean') invalid();
  const events = [];
  let pending = 0;
  let failed = 0;
  const checks = await statuses(repo, pr.head);
  for (const s of checks) {
    const tally = classifyStatus(s);
    if (tally.failed) {
      failed++;
      events.push({
        key: key(['check', pr.head, tally.name, tally.state, s.id, s.updated_at]),
        text: `Failing check: ${tally.name}`,
      });
    } else if (tally.pending) pending++;
  }
  // Gitea says only whether it can merge. "Not mergeable" is also its answer for a draft and while it checks a new
  // head, so it is a conflict only when the same head reads so a second time; until then whether it can merge is unknown
  const unmergeable = pr.state === 'OPEN' && !raw.mergeable && !pr.draft;
  const seen = `${url}#${pr.head}`;
  const conflicts = unmergeable && notMergeable.has(seen);
  if (unmergeable) notMergeable.add(seen);
  if (conflicts) events.push({ key: key(['conflict', pr.head, pr.baseRefName]), text: 'This PR has merge conflicts.' });
  if (addressComments && pr.state === 'OPEN') events.push(...(await feedback(repo, number)));
  const answer = {
    url,
    title: pr.title,
    state: pr.state,
    head: pr.head,
    headRefName: pr.headRefName,
    baseRefName: pr.baseRefName,
    pending,
    checksPassed: checks.length > 0 && failed === 0 && pending === 0,
    mergeable: conflicts ? 'CONFLICTING' : unmergeable ? 'UNKNOWN' : 'MERGEABLE',
    // Gitea does not say whether branch protection (approvals, required checks) is met: its merge refuses what it blocks, by name
    mergeState: pr.draft ? 'DRAFT' : conflicts ? 'DIRTY' : unmergeable ? 'UNKNOWN' : 'CLEAN',
    landing: Array.isArray(raw.labels) && raw.labels.some((/** @type {any} */ l) => record(l) && LANDING_LABELS.has(l.name)),
    failed,
    events,
  };
  return { pr: answer, raw };
}

/**
 * The pull request at `url` as the PR monitor reads one (see readGiteaPullRequest).
 * @param {Run} run
 * @param {string} cwd
 * @param {string} url
 * @param {boolean} addressComments
 */
const readPullRequest = async (run, cwd, url, addressComments) => (await readGiteaPullRequest(run, cwd, url, addressComments)).pr;

/** The repository's default branch, cached for the process: a pull request into it has no parent. */
async function defaultBranch(/** @type {Repo} */ repo, /** @type {Map<string, string>} */ defaults) {
  const name = `${repo.host}/${repo.path}`;
  const known = defaults.get(name);
  if (known) return known;
  const info = await api(repo, repoPath(repo));
  if (!record(info) || !string(info.default_branch)) invalid();
  defaults.set(name, info.default_branch);
  return info.default_branch;
}

/**
 * The pull request whose head is `branch` in the repository itself (never a fork's branch of that name): an open one
 * (from the whole open list), else the most recently updated closed one among the latest page. Gitea lists pull
 * requests without a head filter.
 */
async function branchPullRequest(/** @type {Repo} */ repo, /** @type {string} */ branch, /** @type {{ open?: any[] }} */ cache) {
  const own = (/** @type {any[]} */ list) =>
    list.map((p) => pullRequest(p, repo)).filter((p) => !p.isCrossRepository && p.headRefName === branch);
  cache.open ??= await pages(repo, `${repoPath(repo)}/pulls?state=open`);
  const open = own(cache.open)[0];
  if (open) return open;
  const closed = await api(repo, `${repoPath(repo)}/pulls?state=closed&sort=recentupdate&limit=50&page=1`);
  if (!Array.isArray(closed)) invalid();
  return own(closed)[0] ?? null;
}

/**
 * The pull requests an open one is stacked on, nearest first, as the GitHub provider's readStackParents answers: up
 * its base branches until the default branch, a branch with no pull request, a cycle or MAX_DEPTH. Each parent's
 * statuses are one check.
 * @param {Run} _run
 * @param {string} _cwd
 * @param {{ url: string, headRefName: string, baseRefName: string }} pr
 * @param {Map<string, string>} defaults
 * @param {() => boolean} [current]
 */
async function readStackParents(_run, _cwd, pr, defaults, current = () => true) {
  const of = pullRequestOf(pr.url);
  if (!of) throw new Error('Enter a Gitea or Forgejo pull request URL.');
  const { repo } = of;
  const stop = await defaultBranch(repo, defaults);
  const parents = [];
  const seen = new Set([pr.headRefName]);
  const cache = {};
  let branch = pr.baseRefName;
  while (parents.length < MAX_DEPTH && branch !== stop && !seen.has(branch)) {
    seen.add(branch);
    if (!current()) throw new Error('PR monitoring context changed');
    const parent = await branchPullRequest(repo, branch, cache);
    if (!parent) break;
    const tallies = (await statuses(repo, parent.head)).map(classifyStatus);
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
const forgetAnswers = () => {
  people.clear();
  notMergeable.clear();
  forgetSizes();
};

module.exports = { readPullRequest, readGiteaPullRequest, readStackParents, classifyStatus, view, forgetAnswers, MAX_DEPTH };
