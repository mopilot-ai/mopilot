// The GitHub code-host provider: every pull request and issue operation through GitHub CLI, the default for a remote no other provider claims.
const { readPullRequest } = require('../../prGithub.cjs');
const { readStackParents } = require('../../prStackParents.cjs');
const { draftPullRequest, createPullRequest } = require('../../prCreate.cjs');
const { mergePullRequest } = require('../../prMerge.cjs');
const { createPrStacker } = require('../../prStack.cjs');
const { findPullRequest, fetchPullRequest } = require('../../prSource.cjs');
const { findIssue, fetchIssue } = require('../../issueSource.cjs');
const { readPullRequestPage, readPullRequestDiff } = require('../github/page.cjs');
const { actOnPullRequest, readMergeOptions } = require('../github/actions.cjs');
const { readLinkPeek } = require('../github/peek.cjs');
const { listIssues, readIssuePage } = require('../github/issues.cjs');
const { githubEvents } = require('../../../../shared/triggers/githubEvents.mjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */

/**
 * The pull request or issue a parsed reference (shared/startRef.mjs, never a Linear one) names in `cwd`'s origin
 * repository, or why not. `#12` is a pull request when origin has one of that number, else its issue: GitHub numbers
 * both in one series, so at most one of them exists.
 * @param {Run} run
 * @param {string} cwd
 * @param {{ number: number, repo: string | null, kind: 'pull' | 'issue' | null, host?: string | null }} ref
 * @param {unknown} text
 */
async function findStartSource(run, cwd, ref, text) {
  // a GitLab link names another host's project; `!12` is GitLab's way of writing a pull request, so it is `#12` here
  if (ref.host && ref.host !== 'github.com') return { ok: false, error: `That link is on ${ref.host}, not on this folder’s origin.` };
  if (ref.kind === 'pull' && !ref.repo) text = `#${ref.number}`;
  if (ref.kind === 'issue') {
    // an issue's link to a pull request's number (GitHub redirects it to the pull request) starts from that pull request
    const issue = await findIssue(run, cwd, ref.number, { repo: ref.repo });
    return !issue.ok && 'pull' in issue ? findPullRequest(run, cwd, `#${ref.number}`) : issue;
  }
  const pr = await findPullRequest(run, cwd, text);
  if (pr.ok || !('missing' in pr) || ref.kind === 'pull') return pr;
  const issue = await findIssue(run, cwd, ref.number);
  return issue.ok || !('missing' in issue) ? issue : { ok: false, error: `${pr.missing} has no pull request or issue #${ref.number}.` };
}

module.exports = {
  id: 'github',
  name: 'GitHub',
  // GitHub Enterprise hosts have any name and gh reaches them, so an unclaimed host stays with gh as it always did
  fallback: true,
  matchHost: (/** @type {string} */ host) => host === 'github.com' || host === 'www.github.com' || host === 'ssh.github.com',
  readPullRequest,
  readStackParents,
  draftPullRequest,
  createPullRequest,
  mergePullRequest,
  createStacker: createPrStacker,
  findStartSource,
  fetchPullRequest,
  fetchIssue,
  // optional (docs/code-hosts.md "Pages"): the pull request page's read and diff
  readPullRequestPage,
  readPullRequestDiff,
  // and the page's actions, the merge methods it offers, and the hover card on a link
  actOnPullRequest,
  readMergeOptions,
  readLinkPeek,
  // and the Issues page's
  listIssues,
  readIssuePage,
  // optional (docs/code-hosts.md "Watching for events"): a scheduled task's trigger looks at the signed-in account's events
  watchEvents: githubEvents,
};
