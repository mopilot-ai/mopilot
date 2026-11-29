// Create and merge Gitea or Forgejo pull requests with the user's token: push the branch and open its pull request, and merge one pinned to the head the user saw (Gitea's head_commit_id), after the shared gate, with named refusals.
const { giteaPullRequestUrl, pullRequestHostName } = require('../../../../shared/pullRequest.mjs');
const { mergeBlock } = require('../../../../shared/prMergeGate.mjs');
const { currentBranch, safeRef } = require('../../prCreate.cjs');
const { noteIgnored } = require('../../../ignored.cjs');
const { readPullRequest, readGiteaPullRequest } = require('./read.cjs');
const { api, pages, invalid, record, repoPath, originRepo, pullRequestOf, pullRequest, GiteaError, NOT_GITEA } = require('./api.cjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */

const PUSH_MS = 120_000;
const MERGE_MS = 60_000;
const MAX_TITLE = 256;
const MAX_BODY = 60_000;
const HEAD_MOVED = 'The pull request has new commits since you looked. Review them, then merge again.';
/** Gitea's merge styles, each with the repository setting that allows it, in the order tried when the default is not allowed. */
const STYLES = [
  { style: 'merge', field: 'allow_merge_commits', method: 'MERGE' },
  { style: 'squash', field: 'allow_squash_merge', method: 'SQUASH' },
  { style: 'rebase', field: 'allow_rebase', method: 'REBASE' },
  { style: 'rebase-merge', field: 'allow_rebase_explicit', method: 'REBASE' },
  { style: 'fast-forward-only', field: 'allow_fast_forward_only_merge', method: 'FAST_FORWARD' },
];
/** A refusal with the sentence the window shows for it (`text`, written here: never a bare code or exit status). */
const refuse = (/** @type {string} */ reason, /** @type {string} */ text) => ({ status: /** @type {const} */ ('refused'), reason, text });

/**
 * Push `branch` and open its pull request into `base` (the repository's default branch when empty). One already open
 * for the branch is its answer. Nothing is retried; the caller keeps the input.
 * @param {Run} run
 * @param {string} cwd
 * @param {{ title: string, body: string, base: string, branch: string }} input
 */
async function createPullRequest(run, cwd, input) {
  const { title, body, base, branch } = input ?? {};
  if (typeof title !== 'string' || !title.trim() || title.length > MAX_TITLE) return refuse('invalid', 'Enter a title.');
  if (typeof body !== 'string' || body.length > MAX_BODY) return refuse('invalid', 'The description is too long.');
  if (base !== '' && !safeRef(base)) return refuse('invalid', 'Enter a valid base branch.');
  if (!safeRef(branch)) return refuse('invalid', 'The branch name is not valid.');
  const repo = await originRepo(run, cwd);
  if (!repo) return refuse('not_gitea', NOT_GITEA);
  const now = await currentBranch(run, cwd);
  if (now !== branch)
    return refuse('branch_changed', `The folder is now on ${now ?? 'a detached commit'}, not ${branch}. Reopen the form to start again.`);
  const push = await run('git', ['push', '--set-upstream', 'origin', `refs/heads/${branch}:refs/heads/${branch}`], {
    cwd,
    timeout: PUSH_MS,
  });
  if (!push.ok) return refuse('push_failed', `Couldn’t push ${branch}: ${push.stderr.trim().slice(0, 400) || 'git failed'}`);
  const name = pullRequestHostName(`https://${repo.host}/${repo.path}/pulls/1`);
  try {
    let target = base;
    if (!target) {
      const info = await api(repo, repoPath(repo));
      if (!record(info) || !safeRef(info.default_branch)) invalid();
      target = info.default_branch;
    }
    let made;
    try {
      made = await api(repo, `${repoPath(repo)}/pulls`, {
        method: 'POST',
        body: { head: branch, base: target, title: title.trim(), body },
      });
    } catch (error) {
      if (!(error instanceof GiteaError) || error.status !== 409) throw error;
      // the repository's own branch's: a fork's pull request from a branch of the same name is not this one
      const own = (await pages(repo, `${repoPath(repo)}/pulls?state=open`))
        .map((p) => pullRequest(p, repo))
        .find((p) => !p.isCrossRepository && p.headRefName === branch);
      if (own) return { status: /** @type {const} */ ('exists'), url: own.url };
      throw error;
    }
    const url = giteaPullRequestUrl(made?.html_url);
    return url
      ? { status: /** @type {const} */ ('created'), url }
      : refuse('no_url', `${name} created the pull request but did not return its link. Use “Track pull request…” to attach it.`);
  } catch (error) {
    if (error instanceof GiteaError && error.auth) return refuse('gitea_auth', error.message);
    return refuse('gitea_failed', `${name} refused the pull request: ${/** @type {Error} */ (error).message}`);
  }
}

/** Why Gitea would not merge, as a refusal the row can show. */
function mergeRefusal(/** @type {any} */ error, /** @type {string} */ name) {
  if (error instanceof GiteaError && error.auth) return refuse('gitea_auth', error.message);
  const message = String(error instanceof Error ? error.message : error);
  if (/conflict/i.test(message)) return refuse('conflicts', message);
  // Gitea answers a head_commit_id that is not the pull request's head with 409; its other 409s (a hook refused the
  // push, the base moved while merging) say so in their own words
  if (
    /head commit|head (?:is )?out of date|sha does not match/i.test(message) ||
    (error instanceof GiteaError && error.status === 409 && /^HTTP 409$/.test(message))
  )
    return refuse('head_moved', HEAD_MOVED);
  // branch protection (approvals, required checks), a style the repository does not allow, or no write access
  if ((error instanceof GiteaError && [403, 405].includes(error.status)) || /protect|not allowed|approv/i.test(message))
    return refuse('protected', `${name} refused the merge: ${message}`);
  return refuse('gitea_failed', message);
}

/** The repository's merge style: its default when allowed, else the first allowed; null when none is. */
async function mergeStyle(/** @type {import('./api.cjs').Repo} */ repo) {
  const info = await api(repo, repoPath(repo));
  if (!record(info)) invalid();
  const allowed = STYLES.filter((s) => info[s.field] === true);
  return allowed.find((s) => s.style === info.default_merge_style) ?? allowed[0] ?? null;
}

/**
 * Re-read the pull request, refuse a head other than `head` or anything the shared gate blocks, then merge that exact
 * head (Gitea's `head_commit_id`). `current` retires the merge before its write when the chat or its tracked PR changed.
 * @param {Run} run
 * @param {string} cwd
 * @param {string} url
 * @param {string} head the head commit the user's button was drawn for
 * @param {() => boolean} [current]
 */
async function mergePullRequest(run, cwd, url, head, current = () => true) {
  const of = pullRequestOf(url);
  if (!of || typeof head !== 'string' || !/^[0-9a-f]{40,64}$/i.test(head)) throw new Error('Invalid pull request merge request');
  const { repo, number } = of;
  const name = pullRequestHostName(url);
  let style;
  try {
    const { pr } = await readGiteaPullRequest(run, cwd, url, false);
    if (pr.head !== head.toLowerCase()) return refuse('head_moved', HEAD_MOVED);
    const block = mergeBlock(pr, name);
    if (block) return refuse(block.reason, block.message);
    style = await mergeStyle(repo);
  } catch (error) {
    return mergeRefusal(error, name);
  }
  if (!style)
    return refuse('protected', `${name} allows no merge style for this repository. Open the pull request on ${name} to merge it.`);
  if (!current()) return refuse('retired', 'The chat or its pull request changed. Nothing was merged.');
  /** @type {ReturnType<typeof refuse> | null} */
  let refusal = null;
  let unanswered = false;
  try {
    await api(repo, `${repoPath(repo)}/pulls/${number}/merge`, {
      method: 'POST',
      body: { Do: style.style, head_commit_id: head.toLowerCase() },
      timeout: MERGE_MS,
    });
  } catch (error) {
    refusal = mergeRefusal(error, name);
    unanswered = error instanceof GiteaError && error.status === 0;
  }
  // the call's answer is not the outcome: a merge can land although the call timed out. What Gitea now says is.
  const state = await readPullRequest(run, cwd, url, false).then(
    (pr) => pr.state,
    (error) => (noteIgnored('read a Gitea pull request after its merge', error), null),
  );
  if (state === 'MERGED') return { status: /** @type {const} */ ('merged'), method: style.method };
  if (refusal && !unanswered) return refusal;
  if (unanswered)
    return {
      status: /** @type {const} */ ('accepted'),
      text: `${name} didn’t answer the merge, so whether it merged isn’t known yet. Its row shows when it lands.`,
    };
  return {
    status: /** @type {const} */ ('accepted'),
    text: `${name} accepted the merge, but the pull request is not merged yet. Its row shows when it lands.`,
  };
}

module.exports = { createPullRequest, mergePullRequest, mergeRefusal };
