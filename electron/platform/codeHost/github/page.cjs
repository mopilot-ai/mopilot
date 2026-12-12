// The GitHub provider's pull request page: one read of a pull request (description, reviews, comments, inline threads, checks, files) and its diff, through GitHub CLI, answered in the page's host-neutral shape.
const { githubPullRequestUrl } = require('../../../../shared/pullRequest.mjs');
const { REVIEW_THREADS_QUERY, parseReviewThreads } = require('../../../../shared/prReviewThreads.mjs');
const { signInProblem, SIGN_IN } = require('../../prCreate.cjs');
const { noteIgnored } = require('../../../ignored.cjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */
/** @typedef {'signed_out' | 'no_cli' | 'not_found' | 'rate_limited' | 'unsupported' | 'failed'} Reason */
/** @typedef {{ ok: false, reason: Reason, error: string }} Refusal */

const GH_MS = 30_000;
/** A diff longer than this is read on GitHub: the window draws every line it is sent. */
const MAX_DIFF = 1_500_000;
const FIELDS =
  'number,url,title,state,isDraft,body,author,headRefName,baseRefName,headRefOid,additions,deletions,changedFiles,files,' +
  'mergeable,mergeStateStatus,reviewDecision,latestReviews,reviewRequests,comments,reviews,statusCheckRollup,updatedAt';
const STATES = { OPEN: 'open', MERGED: 'merged', CLOSED: 'closed' };
const VERDICTS = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changes',
  COMMENTED: 'commented',
};
const NOT_A_PR = 'Enter a GitHub pull request link.';
/** A link with plain names only: the page's "in new chat" requests write it, and the repository's name, into commands. */
const PLAIN = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;

/** @returns {Refusal} */
const refuse = (/** @type {Reason} */ reason, /** @type {string} */ error) => ({
  ok: false,
  reason,
  error,
});

/**
 * Why gh couldn't answer, in words for the window; gh's own go to the log.
 * @param {{ code?: unknown, stdout: string, stderr: string }} r
 * @param {string} what
 * @returns {Refusal}
 */
function ghRefusal(r, what) {
  if (r.code === 'ENOENT') return refuse('no_cli', 'GitHub CLI isn’t installed. Install gh, then retry.');
  const said = `${r.stderr}\n${r.stdout}`.trim();
  if (signInProblem(said)) return refuse('signed_out', SIGN_IN);
  if (/rate limit/i.test(said)) return refuse('rate_limited', 'GitHub is limiting requests right now. Try again in a few minutes.');
  if (/could not resolve to a (repository|pullrequest)|no pull requests? found|HTTP 404/i.test(said))
    return refuse('not_found', 'GitHub has no such pull request, or this account can’t see it.');
  if (/too_large|diff exceeded|HTTP 406/i.test(said)) return refuse('failed', 'This diff is too large to show here. Open it on GitHub.');
  console.warn(`[prPage] ${what} failed: ${said}`);
  return refuse('failed', said ? 'GitHub CLI couldn’t read this. Try again.' : 'GitHub CLI did not answer. Try again.');
}

const record = (/** @type {unknown} */ v) => (v && typeof v === 'object' && !Array.isArray(v) ? /** @type {any} */ (v) : null);
const str = (/** @type {unknown} */ v) => (typeof v === 'string' && v ? v : null);
const count = (/** @type {unknown} */ v) => (Number.isSafeInteger(v) && /** @type {number} */ (v) >= 0 ? /** @type {number} */ (v) : 0);
const list = (/** @type {unknown} */ v) => (Array.isArray(v) ? v.map(record).filter(Boolean) : []);
const login = (/** @type {any} */ who) => str(record(who)?.login) ?? 'ghost';
/** Only a web link is ever offered to open. */
const link = (/** @type {unknown} */ v) => (typeof v === 'string' && /^https?:\/\//i.test(v) ? v : null);

/** One status rollup entry (a check run, or a commit status) as the page lists it; null for one that names nothing. */
function checkOf(/** @type {any} */ c) {
  if (c.__typename === 'StatusContext') {
    const state = str(c.state)?.toLowerCase() ?? '';
    const running = state === 'pending' || state === 'expected';
    const name = str(c.context);
    return name
      ? {
          name,
          status: running ? 'in_progress' : 'completed',
          conclusion: running ? null : state,
          url: link(c.targetUrl),
          startedAt: str(c.startedAt),
          completedAt: null,
        }
      : null;
  }
  const name = str(c.name);
  return name
    ? {
        name,
        status: str(c.status)?.toLowerCase() ?? '',
        conclusion: str(c.conclusion)?.toLowerCase() ?? null,
        url: link(c.detailsUrl),
        startedAt: str(c.startedAt),
        completedAt: str(c.completedAt),
      }
    : null;
}

/** Everyone asked or heard from: the latest verdict of each reviewer, then those still asked (a team by its name). */
function reviewersOf(/** @type {any} */ pr) {
  const seen = new Map();
  for (const r of list(pr.latestReviews)) {
    const verdict = VERDICTS[/** @type {keyof typeof VERDICTS} */ (r.state)];
    if (verdict) seen.set(login(r.author), verdict);
  }
  for (const r of list(pr.reviewRequests)) {
    const who = str(r.login) ?? str(r.slug) ?? str(r.name);
    if (who) seen.set(who, 'requested');
  }
  return [...seen].map(([name, state]) => ({ login: name, state }));
}

/** The conversation, oldest first: comments, and reviews that say something or give a verdict. */
function commentsOf(/** @type {any} */ pr) {
  const out = list(pr.comments).map((c, i) => ({
    id: str(c.id) ?? `comment-${i}`,
    author: login(c.author),
    body: typeof c.body === 'string' ? c.body : '',
    at: str(c.createdAt),
    kind: 'comment',
    url: link(c.url),
  }));
  list(pr.reviews).forEach((r, i) => {
    const verdict = VERDICTS[/** @type {keyof typeof VERDICTS} */ (r.state)];
    const body = typeof r.body === 'string' ? r.body : '';
    // a bare "commented" review is the shell of its inline comments, which the threads show
    if (!verdict || (verdict === 'commented' && !body.trim())) return;
    out.push({
      id: str(r.id) ?? `review-${i}`,
      author: login(r.author),
      body,
      at: str(r.submittedAt),
      kind: verdict,
      url: null,
    });
  });
  return out.sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''));
}

/**
 * GitHub's answer to the page's `gh pr view`, or null when it lacks what the page cannot do without.
 * @param {any} pr
 * @param {string} url
 */
function pageOf(pr, url) {
  if (!pr) return null;
  // GitHub answers a moved or renamed repository's link with the pull request's new one, under the same number
  const found = githubPullRequestUrl(pr.url);
  if (!found || !PLAIN.test(found) || found.split('/').pop() !== url.split('/').pop()) return null;
  const state = STATES[/** @type {keyof typeof STATES} */ (pr.state)];
  if (!state || !str(pr.title) || !str(pr.headRefOid) || !Array.isArray(pr.statusCheckRollup)) return null;
  const files = list(pr.files)
    .filter((f) => str(f.path))
    .map((f) => ({
      path: String(f.path),
      additions: count(f.additions),
      deletions: count(f.deletions),
    }));
  return {
    url: found,
    // as the host writes them; the link above is the lowercased one everything compares by
    webUrl: String(pr.url),
    // as the host cases it, from the parsed link: the parser drops what a raw answer could hide in it
    repo: new URL(pr.url).pathname.split('/').slice(1, 3).join('/'),
    number: count(pr.number),
    title: String(pr.title),
    state: state === 'open' && pr.isDraft === true ? 'draft' : state,
    author: login(pr.author),
    head: String(pr.headRefOid),
    headRefName: str(pr.headRefName) ?? '',
    baseRefName: str(pr.baseRefName) ?? '',
    additions: count(pr.additions),
    deletions: count(pr.deletions),
    changedFiles: count(pr.changedFiles),
    files,
    body: typeof pr.body === 'string' ? pr.body : '',
    updatedAt: str(pr.updatedAt),
    mergeable: str(pr.mergeable),
    mergeStateStatus: str(pr.mergeStateStatus),
    reviewDecision: str(pr.reviewDecision),
    reviewers: reviewersOf(pr),
    comments: commentsOf(pr),
    checks: list(pr.statusCheckRollup).map(checkOf).filter(Boolean),
  };
}

/** GitHub's JSON, or null (and a note in the log) for anything else. */
function parsed(/** @type {string} */ text, /** @type {string} */ what) {
  try {
    return JSON.parse(text);
  } catch (error) {
    noteIgnored(what, error);
    return null;
  }
}

/**
 * The inline review threads, or why they couldn't be read: the rest of the page still shows.
 * @param {Run} run
 * @param {string} cwd
 * @param {string} url
 */
async function readThreads(run, cwd, url) {
  const [, owner, name, , number] = new URL(url).pathname.split('/');
  const args = [
    'api',
    'graphql',
    '-f',
    `query=${REVIEW_THREADS_QUERY}`,
    '-f',
    `owner=${owner}`,
    '-f',
    `name=${name}`,
    '-F',
    `number=${number}`,
  ];
  const r = await run('gh', args, { cwd, timeout: GH_MS });
  if (!r.ok)
    return {
      threads: [],
      threadsLimited: false,
      threadsError: ghRefusal(r, 'gh api graphql').error,
    };
  try {
    const { threads, limited } = parseReviewThreads(JSON.parse(r.stdout));
    return { threads, threadsLimited: limited, threadsError: null };
  } catch (error) {
    noteIgnored('read gh review threads', error);
    return {
      threads: [],
      threadsLimited: false,
      threadsError: 'GitHub sent incomplete review comments.',
    };
  }
}

/**
 * The pull request at `url` as its page shows it, or why not.
 * @param {Run} run
 * @param {string} cwd
 * @param {unknown} url
 */
async function readPullRequestPage(run, cwd, url) {
  const canonical = githubPullRequestUrl(url);
  if (!canonical) return refuse('not_found', NOT_A_PR);
  const r = await run('gh', ['pr', 'view', canonical, '--json', FIELDS], {
    cwd,
    timeout: GH_MS,
  });
  if (!r.ok) return ghRefusal(r, 'gh pr view');
  const page = pageOf(parsed(r.stdout, 'read gh pr view output'), canonical);
  if (!page) return refuse('failed', 'GitHub returned incomplete pull request data. Try again.');
  return {
    ok: /** @type {const} */ (true),
    page: { ...page, ...(await readThreads(run, cwd, page.url)) },
  };
}

/**
 * The pull request's unified diff, or why not.
 * @param {Run} run
 * @param {string} cwd
 * @param {unknown} url
 */
async function readPullRequestDiff(run, cwd, url) {
  const canonical = githubPullRequestUrl(url);
  if (!canonical) return refuse('not_found', NOT_A_PR);
  const r = await run('gh', ['pr', 'diff', canonical], { cwd, timeout: GH_MS });
  if (!r.ok) return ghRefusal(r, 'gh pr diff');
  if (r.stdout.length > MAX_DIFF) return refuse('failed', 'This diff is too large to show here. Open it on GitHub.');
  return { ok: /** @type {const} */ (true), diff: r.stdout };
}

module.exports = {
  readPullRequestPage,
  readPullRequestDiff,
  ghRefusal,
  pageOf,
  MAX_DIFF,
};
