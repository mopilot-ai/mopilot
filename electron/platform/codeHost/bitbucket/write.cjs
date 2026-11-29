// Create and merge Bitbucket Cloud pull requests with the user's token: push the branch and open its pull request, and merge one only while its head is the one the user saw, after the shared gate, with named refusals.
const { bitbucketPullRequestUrl } = require('../../../../shared/pullRequest.mjs');
const { mergeBlock } = require('../../../../shared/prMergeGate.mjs');
const { currentBranch, safeRef } = require('../../prCreate.cjs');
const { noteIgnored } = require('../../../ignored.cjs');
const { readBitbucketPullRequest } = require('./read.cjs');
const {
  api,
  invalid,
  record,
  repoPath,
  quoted,
  originRepo,
  pullRequestOf,
  pullRequest,
  BitbucketError,
  NOT_BITBUCKET,
} = require('./api.cjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */

const PUSH_MS = 120_000;
const MERGE_MS = 60_000;
const MAX_TITLE = 256;
const MAX_BODY = 60_000;
const HEAD_MOVED = 'The pull request has new commits since you looked. Review them, then merge again.';
/** Bitbucket's merge strategies, as the merge's answer names its method. */
const METHODS = /** @type {Record<string, string>} */ ({
  merge_commit: 'MERGE',
  squash: 'SQUASH',
  squash_fast_forward: 'SQUASH',
  fast_forward: 'FAST_FORWARD',
  rebase_fast_forward: 'REBASE',
  rebase_merge: 'REBASE',
});
/** A refusal with the sentence the window shows for it (`text`, written here: never a bare code or exit status). */
const refuse = (/** @type {string} */ reason, /** @type {string} */ text) => ({ status: /** @type {const} */ ('refused'), reason, text });

/** A failed call as a refusal: the token's problem by name, else Bitbucket's words under `what`. */
function failed(/** @type {any} */ error, /** @type {string} */ what) {
  if (error instanceof BitbucketError && error.auth) return refuse('bitbucket_auth', error.message);
  return refuse('bitbucket_failed', `${what}${error.message}`);
}

/**
 * Push `branch` and open its pull request into `base` (the repository's main branch when empty). One already open for
 * the branch is its answer. Nothing is retried; the caller keeps the input.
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
  if (!repo) return refuse('not_bitbucket', NOT_BITBUCKET);
  const now = await currentBranch(run, cwd);
  if (now !== branch)
    return refuse('branch_changed', `The folder is now on ${now ?? 'a detached commit'}, not ${branch}. Reopen the form to start again.`);
  const push = await run('git', ['push', '--set-upstream', 'origin', `refs/heads/${branch}:refs/heads/${branch}`], {
    cwd,
    timeout: PUSH_MS,
  });
  if (!push.ok) return refuse('push_failed', `Couldn’t push ${branch}: ${push.stderr.trim().slice(0, 400) || 'git failed'}`);
  try {
    let target = base;
    if (!target) {
      const info = await api(repoPath(repo));
      if (!record(info) || !record(info.mainbranch) || !safeRef(info.mainbranch.name)) invalid();
      target = info.mainbranch.name;
    }
    let made;
    try {
      made = await api(`${repoPath(repo)}/pullrequests`, {
        method: 'POST',
        body: { title: title.trim(), description: body, source: { branch: { name: branch } }, destination: { branch: { name: target } } },
      });
    } catch (error) {
      if (!(error instanceof BitbucketError) || error.status !== 400 || !/already|open pull request/i.test(error.message)) throw error;
      const page = await api(
        `${repoPath(repo)}/pullrequests?q=${encodeURIComponent(`source.branch.name = ${quoted(branch)}`)}&state=OPEN&pagelen=20`,
      );
      // the repository's own branch's: a fork's pull request from a branch of the same name is not this one
      const own = (record(page) && Array.isArray(page.values) ? page.values : [])
        .map(pullRequest)
        .find((pr) => !pr.isCrossRepository && pr.headRefName === branch);
      if (own) return { status: /** @type {const} */ ('exists'), url: own.url };
      throw error;
    }
    const url = bitbucketPullRequestUrl(made?.links?.html?.href);
    return url
      ? { status: /** @type {const} */ ('created'), url }
      : refuse('no_url', 'Bitbucket created the pull request but did not return its link. Use “Track pull request…” to attach it.');
  } catch (error) {
    return failed(error, 'Bitbucket refused the pull request: ');
  }
}

/** Why Bitbucket would not merge, as a refusal the row can show. */
function mergeRefusal(/** @type {any} */ error) {
  if (error instanceof BitbucketError && error.auth) return refuse('bitbucket_auth', error.message);
  const message = String(error?.message ?? error);
  if (/conflict/i.test(message)) return refuse('conflicts', message);
  // unmet merge checks (approvals, builds, tasks), branch restrictions or no write access
  if ((error instanceof BitbucketError && [400, 403, 405].includes(error.status)) || /merge check|restriction|not allowed/i.test(message))
    return refuse('protected', `Bitbucket refused the merge: ${message}`);
  return refuse('bitbucket_failed', message);
}

/**
 * Re-read the pull request, refuse a head other than `head` or anything the shared gate blocks, then merge it with
 * its destination branch's default strategy and its author's choice of closing the source branch. Bitbucket's merge
 * takes no commit to pin, so the pin is this read just before it. `current` retires the merge before its write when
 * the chat or its tracked PR changed.
 * @param {Run} run
 * @param {string} cwd
 * @param {string} url
 * @param {string} head the head commit the user's button was drawn for
 * @param {() => boolean} [current]
 */
async function mergePullRequest(run, cwd, url, head, current = () => true) {
  const of = pullRequestOf(url);
  if (!of || typeof head !== 'string' || !/^[0-9a-f]{7,64}$/i.test(head)) throw new Error('Invalid pull request merge request');
  const { repo, id } = of;
  /** @type {Record<string, unknown>} */
  const body = { type: 'pullrequest' };
  let strategy = null;
  try {
    const { pr, raw } = await readBitbucketPullRequest(run, cwd, url, false);
    if (pr.head !== head.toLowerCase()) return refuse('head_moved', HEAD_MOVED);
    const block = mergeBlock(pr, 'Bitbucket');
    if (block) return refuse(block.reason, block.message);
    const dst = raw.destination.branch;
    if (typeof dst.default_merge_strategy === 'string' && Object.hasOwn(METHODS, dst.default_merge_strategy))
      strategy = body.merge_strategy = dst.default_merge_strategy;
    if (typeof raw.close_source_branch === 'boolean') body.close_source_branch = raw.close_source_branch;
  } catch (error) {
    return mergeRefusal(error);
  }
  if (!current()) return refuse('retired', 'The chat or its pull request changed. Nothing was merged.');
  /** @type {ReturnType<typeof refuse> | null} */
  let refusal = null;
  let unanswered = false;
  try {
    await api(`${repoPath(repo)}/pullrequests/${id}/merge`, { method: 'POST', body, timeout: MERGE_MS });
  } catch (error) {
    refusal = mergeRefusal(error);
    unanswered = error instanceof BitbucketError && error.status === 0;
  }
  // the call's answer is not the outcome: a merge can land although the call timed out. What Bitbucket now says is,
  // from the pull request alone (a merged one's commits and source branch may be gone)
  const after = await api(`${repoPath(repo)}/pullrequests/${id}`).then(
    (raw) => pullRequest(raw),
    (error) => (noteIgnored('read a Bitbucket pull request after its merge', error), null),
  );
  if (after?.state === 'MERGED') {
    const method = strategy ? METHODS[strategy] : 'MERGE';
    // Bitbucket's merge takes no commit to pin: commits pushed after the read went in too, and the user is told so
    return head.toLowerCase().startsWith(after.short)
      ? { status: /** @type {const} */ ('merged'), method }
      : {
          status: /** @type {const} */ ('merged'),
          method,
          text: 'Pull request merged, with commits pushed after you looked: Bitbucket’s merge cannot be pinned to a commit. Review what was merged.',
        };
  }
  if (refusal && !unanswered) return refusal;
  if (unanswered)
    return {
      status: /** @type {const} */ ('accepted'),
      text: 'Bitbucket didn’t answer the merge, so whether it merged isn’t known yet. Its row shows when it lands.',
    };
  return {
    status: /** @type {const} */ ('accepted'),
    text: 'Bitbucket accepted the merge, but the pull request is not merged yet (Bitbucket is still finishing). Its row shows when it lands.',
  };
}

module.exports = { createPullRequest, mergePullRequest, mergeRefusal };
