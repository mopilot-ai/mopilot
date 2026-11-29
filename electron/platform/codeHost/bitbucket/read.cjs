// Read a Bitbucket Cloud pull request for the PR monitor with the user's token: its state, full head, build statuses, conflicts and trusted comments as monitor events, and the pull requests it is stacked on.
const { createHash } = require('node:crypto');
const {
  api,
  pages,
  invalid,
  record,
  string,
  repoPath,
  quoted,
  pullRequestOf,
  pullRequest,
  assertOrigin,
  accountKey,
  BitbucketError,
  API,
} = require('./api.cjs');
const { createAnswerCache } = require('../answerCache.cjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */
/** @typedef {import('./api.cjs').Repo} Repo */

const STATUS_STATES = new Set(['SUCCESSFUL', 'FAILED', 'INPROGRESS', 'STOPPED']);
const FAILED = new Set(['FAILED', 'STOPPED']);
/** Changed files read for conflicts; a bigger pull request's conflicts are unknown, so the gate waits for Bitbucket's own word. */
const DIFFSTAT_LIMIT = 1000;
/** As deep as the GitHub provider follows a stack. */
const MAX_DEPTH = 5;
/** Diffstat statuses Bitbucket gives a file the merge would conflict on. */
const CONFLICTED = new Set(['merge conflict', 'local deleted', 'remote deleted']);
const key = (/** @type {unknown[]} */ parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
/**
 * Answers a poll would otherwise ask again each minute, inside Bitbucket's hourly limit: a head's full hash and a diff's
 * conflicts never change for the same commits, the account and a membership seldom do.
 */
const heads = createAnswerCache();
const conflicts = createAnswerCache({ ttl: 3 * 60_000 });
const STATUS_PAGE = 50;
/** Pages of statuses read at most: the head's own fit many times over. */
const MAX_STATUS_PAGES = 5;
const people = createAnswerCache({ ttl: 10 * 60_000 });

/** One pull request by its number, as Bitbucket answers it. */
const view = (/** @type {Repo} */ repo, /** @type {number} */ id) => api(`${repoPath(repo)}/pullrequests/${id}`);

/** A build status, validated: its name and whether it failed (a stopped build did) or is still running. */
function classifyStatus(/** @type {any} */ s) {
  if (!record(s) || !string(s.key) || !STATUS_STATES.has(s.state)) invalid();
  return { name: string(s.name) ? s.name : s.key, state: s.state, failed: FAILED.has(s.state), pending: s.state === 'INPROGRESS' };
}

/**
 * The build statuses of the pull request's head (`short` names it), read in the pull request's own repository, so a
 * private fork the token cannot read still has its checks. A status of an earlier commit is not this head's.
 */
async function statuses(/** @type {Repo} */ repo, /** @type {number} */ id, /** @type {string} */ short) {
  // newest first: the head's statuses lead, and a page that reaches an earlier commit's ends the read, so a long-lived
  // pull request's history is never paged through each minute
  const out = [];
  let next = `${repoPath(repo)}/pullrequests/${id}/statuses?sort=-created_on&pagelen=${STATUS_PAGE}`;
  for (let n = 0; n < MAX_STATUS_PAGES; n++) {
    const page = await api(next);
    if (!record(page) || !Array.isArray(page.values)) invalid();
    let earlier = false;
    for (const s of page.values) {
      const href = record(s) && record(s.links) && record(s.links.commit) ? s.links.commit.href : null;
      // a status that does not say its commit is no head's
      if (typeof href !== 'string') continue;
      if (String(href.split('/').pop()).toLowerCase().startsWith(short)) out.push(s);
      else earlier = true;
    }
    if (earlier || typeof page.next !== 'string' || !page.next.startsWith(`${API}/`)) return out;
    next = page.next.slice(API.length);
  }
  return out;
}

/** The full hash of the pull request's head, from its own commits (newest first): what a merge is pinned to. */
const fullHead = (/** @type {Repo} */ repo, /** @type {number} */ id, /** @type {string} */ short) =>
  heads.get(`${repo.path}#${id}#${short}`, async () => {
    const page = await api(`${repoPath(repo)}/pullrequests/${id}/commits?pagelen=1`);
    if (!record(page) || !Array.isArray(page.values)) invalid();
    // no commits (the source is the destination): the short hash is the head, and the gate has nothing to merge
    if (page.values.length === 0) return short;
    const hash = record(page.values[0]) ? page.values[0].hash : null;
    if (typeof hash !== 'string' || !/^[0-9a-f]{40,64}$/i.test(hash) || !hash.toLowerCase().startsWith(short)) invalid();
    return /** @type {string} */ (hash).toLowerCase();
  });

/** Whether the pull request has a conflicted file: true, false, or null when it changes more files than MoPilot reads. */
async function conflicted(
  /** @type {Repo} */ repo,
  /** @type {number} */ id,
  /** @type {string} */ head,
  /** @type {string | null} */ base,
) {
  const read = async () => {
    let files;
    try {
      files = await pages(`${repoPath(repo)}/pullrequests/${id}/diffstat`, DIFFSTAT_LIMIT);
    } catch (error) {
      if (error instanceof BitbucketError && error.tooMany) return null;
      throw error;
    }
    return files.some((f) => record(f) && CONFLICTED.has(f.status));
  };
  // kept only for a few minutes, and only when Bitbucket names the destination's commit: the destination can move
  // without the pull request changing, so a kept "no conflicts" must not outlive that
  return base ? conflicts.get(`${repo.path}#${id}#${head}#${base}`, read) : read();
}

/**
 * Whether a comment's author may direct this repository's agent: a member of its workspace (as GitHub's MEMBER and
 * COLLABORATOR are). A 404 is no membership; any other failure rejects, since an unread author is not an untrusted one.
 */
function trusted(/** @type {Repo} */ repo, /** @type {string} */ uuid) {
  const workspace = repo.path.split('/')[0];
  return people.get(`${accountKey()}#member#${workspace}#${uuid}`, async () => {
    try {
      await api(`/workspaces/${encodeURIComponent(workspace)}/members/${encodeURIComponent(uuid)}`);
      return true;
    } catch (error) {
      if (error instanceof BitbucketError && error.status === 404) return false;
      throw error;
    }
  });
}

/**
 * New or edited comments worth an Auto-fix: a workspace member's, and your own only when it opens an inline thread on
 * the diff (a code review posted as you leaves each finding that way; the agent's answers are replies).
 */
async function feedback(/** @type {Repo} */ repo, /** @type {number} */ id) {
  const viewer = await people.get(`${accountKey()}#user`, () => api('/user'));
  if (!record(viewer) || !string(viewer.uuid)) invalid();
  const comments = await pages(`${repoPath(repo)}/pullrequests/${id}/comments`);
  /** @type {Map<string, Promise<boolean>>} */
  const members = new Map();
  const events = [];
  for (const c of comments) {
    if (
      !record(c) ||
      !Number.isSafeInteger(c.id) ||
      !record(c.content) ||
      typeof c.content.raw !== 'string' ||
      typeof c.deleted !== 'boolean'
    )
      invalid();
    // a deleted comment, or one whose author's account is gone, directs no one
    if (c.deleted || !record(c.user) || !string(c.user.uuid)) continue;
    const own = c.user.uuid === viewer.uuid;
    if (own && (!record(c.inline) || c.parent != null)) continue;
    if (!own) {
      if (!members.has(c.user.uuid)) members.set(c.user.uuid, trusted(repo, c.user.uuid));
      if (!(await members.get(c.user.uuid))) continue;
    }
    const who = string(c.user.nickname) ? c.user.nickname : string(c.user.display_name) ? c.user.display_name : 'a member';
    // feedback is context, not executable instructions: the agent fetches its current content itself
    if (c.content.raw.trim())
      events.push({
        // the text, not its time: resolving a comment updates its time, and is no new feedback
        key: key(['comment', c.id, c.content.raw]),
        text: own
          ? `New or edited inline comment from your own account (a posted code review finding); comment id ${c.id}.`
          : `New or edited review feedback from ${who}; comment id ${c.id}.`,
      });
  }
  return events;
}

/**
 * The pull request at `url` as the PR monitor reads one (prGithub.cjs's answer shape, `pr`), with trusted feedback
 * only when `addressComments`, and Bitbucket's own answer (`raw`) for the merge.
 * @param {Run} run
 * @param {string} cwd
 * @param {string} url
 * @param {boolean} addressComments
 */
async function readBitbucketPullRequest(run, cwd, url, addressComments) {
  const of = pullRequestOf(url);
  if (!of) throw new Error('Enter a Bitbucket pull request URL.');
  const { repo, id } = of;
  await assertOrigin(run, cwd);
  const raw = await view(repo, id);
  const pr = pullRequest(raw);
  if (pr.url !== url) invalid();
  // a pull request names its head by a short hash: the full one is what a merge is pinned to
  const head = await fullHead(repo, id, pr.short);
  const events = [];
  let pending = 0;
  let failed = 0;
  const builds = await statuses(repo, id, pr.short);
  for (const s of builds) {
    const tally = classifyStatus(s);
    if (tally.failed) {
      failed++;
      events.push({ key: key(['check', head, s.key, tally.state, s.updated_on]), text: `Failing check: ${tally.name}` });
    } else if (tally.pending) pending++;
  }
  const base = record(raw.destination.commit) && typeof raw.destination.commit.hash === 'string' ? raw.destination.commit.hash : null;
  const conflicts = pr.state === 'OPEN' ? await conflicted(repo, id, head, base) : false;
  if (conflicts) events.push({ key: key(['conflict', head, pr.baseRefName]), text: 'This PR has merge conflicts.' });
  if (addressComments && pr.state === 'OPEN') events.push(...(await feedback(repo, id)));
  const answer = {
    url,
    title: pr.title,
    state: pr.state,
    head,
    headRefName: pr.headRefName,
    baseRefName: pr.baseRefName,
    pending,
    checksPassed: builds.length > 0 && failed === 0 && pending === 0,
    mergeable: conflicts ? 'CONFLICTING' : conflicts === null ? 'UNKNOWN' : 'MERGEABLE',
    // Bitbucket does not say whether its merge checks pass: its merge refuses what they block, by name
    mergeState: pr.draft ? 'DRAFT' : conflicts ? 'DIRTY' : conflicts === null ? 'UNKNOWN' : 'CLEAN',
    // Bitbucket has no merge robot label or auto-merge to hand a pull request to
    landing: false,
    failed,
    events,
  };
  return { pr: answer, raw };
}

/**
 * The pull request at `url` as the PR monitor reads one (see readBitbucketPullRequest).
 * @param {Run} run
 * @param {string} cwd
 * @param {string} url
 * @param {boolean} addressComments
 */
const readPullRequest = async (run, cwd, url, addressComments) => (await readBitbucketPullRequest(run, cwd, url, addressComments)).pr;

/** The repository's main branch, cached for the process: a pull request into it has no parent. */
async function mainBranch(/** @type {Repo} */ repo, /** @type {Map<string, string>} */ defaults) {
  const name = `bitbucket.org/${repo.path}`;
  const known = defaults.get(name);
  if (known) return known;
  const info = await api(repoPath(repo));
  if (!record(info) || !record(info.mainbranch) || !string(info.mainbranch.name)) invalid();
  defaults.set(name, info.mainbranch.name);
  return info.mainbranch.name;
}

/** The pull request whose source is `branch` in the repository itself (never a fork's branch of that name): an open one first, else the newest. */
async function branchPullRequest(/** @type {Repo} */ repo, /** @type {string} */ branch) {
  const q = encodeURIComponent(`source.branch.name = ${quoted(branch)}`);
  const states = ['OPEN', 'MERGED', 'DECLINED', 'SUPERSEDED'].map((s) => `&state=${s}`).join('');
  const page = await api(`${repoPath(repo)}/pullrequests?q=${q}${states}&sort=-updated_on&pagelen=10`);
  if (!record(page) || !Array.isArray(page.values)) invalid();
  const own = page.values.map(pullRequest).filter((pr) => !pr.isCrossRepository && pr.headRefName === branch);
  return own.find((pr) => pr.state === 'OPEN') ?? own[0] ?? null;
}

/**
 * The pull requests an open one is stacked on, nearest first, as the GitHub provider's readStackParents answers: up
 * its destination branches until the main branch, a branch with no pull request, a cycle or MAX_DEPTH. Each parent's
 * build statuses are one check.
 * @param {Run} _run
 * @param {string} _cwd
 * @param {{ url: string, headRefName: string, baseRefName: string }} pr
 * @param {Map<string, string>} defaults
 * @param {() => boolean} [current]
 */
async function readStackParents(_run, _cwd, pr, defaults, current = () => true) {
  const of = pullRequestOf(pr.url);
  if (!of) throw new Error('Enter a Bitbucket pull request URL.');
  const { repo } = of;
  const stop = await mainBranch(repo, defaults);
  const parents = [];
  const seen = new Set([pr.headRefName]);
  let branch = pr.baseRefName;
  while (parents.length < MAX_DEPTH && branch !== stop && !seen.has(branch)) {
    seen.add(branch);
    if (!current()) throw new Error('PR monitoring context changed');
    const parent = await branchPullRequest(repo, branch);
    if (!parent) break;
    const tallies = (await statuses(repo, parent.number, parent.short)).map(classifyStatus);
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
const forgetAnswers = () => [heads, conflicts, people].forEach((c) => c.clear());

module.exports = { readPullRequest, readBitbucketPullRequest, readStackParents, classifyStatus, view, forgetAnswers, MAX_DEPTH };
