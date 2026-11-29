// Create and complete Azure DevOps pull requests with the user's token: push the branch and open its pull request, and complete one pinned to the head the user saw (lastMergeSourceCommit), after the shared gate, with named refusals.
const { mergeBlock } = require('../../../../shared/prMergeGate.mjs');
const { currentBranch, safeRef } = require('../../prCreate.cjs');
const { noteIgnored } = require('../../../ignored.cjs');
const { readPullRequest, readAzurePullRequest } = require('./read.cjs');
const {
  api,
  pages,
  invalid,
  record,
  repoPath,
  originRepo,
  pullRequestOf,
  pullRequest,
  linkOf,
  AzureError,
  NOT_AZURE,
} = require('./api.cjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */

const PUSH_MS = 120_000;
const MERGE_MS = 60_000;
const MAX_TITLE = 256;
const MAX_BODY = 4000;
const HEAD_MOVED = 'The pull request has new commits since you looked. Review them, then merge again.';
/** Azure DevOps's merge strategies, each with the merge-strategy policy setting that allows it, in the order tried. */
const STRATEGIES = [
  { strategy: 'noFastForward', setting: 'allowNoFastForward', method: 'MERGE' },
  { strategy: 'squash', setting: 'allowSquash', method: 'SQUASH' },
  { strategy: 'rebase', setting: 'allowRebase', method: 'REBASE' },
  { strategy: 'rebaseMerge', setting: 'allowRebaseMerge', method: 'REBASE' },
];
/** A refusal with the sentence the window shows for it (`text`, written here: never a bare code or exit status). */
const refuse = (/** @type {string} */ reason, /** @type {string} */ text) => ({ status: /** @type {const} */ ('refused'), reason, text });

/**
 * Push `branch` and open its pull request into `base` (the repository's default branch when empty). One already active
 * for the branch is its answer. Nothing is retried; the caller keeps the input.
 * @param {Run} run
 * @param {string} cwd
 * @param {{ title: string, body: string, base: string, branch: string }} input
 */
async function createPullRequest(run, cwd, input) {
  const { title, body, base, branch } = input ?? {};
  if (typeof title !== 'string' || !title.trim() || title.length > MAX_TITLE) return refuse('invalid', 'Enter a title.');
  if (typeof body !== 'string' || body.length > MAX_BODY)
    return refuse('invalid', 'The description is too long for Azure DevOps (4,000 characters).');
  if (base !== '' && !safeRef(base)) return refuse('invalid', 'Enter a valid base branch.');
  if (!safeRef(branch)) return refuse('invalid', 'The branch name is not valid.');
  const repo = await originRepo(run, cwd);
  if (!repo) return refuse('not_azure', NOT_AZURE);
  const now = await currentBranch(run, cwd);
  if (now !== branch)
    return refuse('branch_changed', `The folder is now on ${now ?? 'a detached commit'}, not ${branch}. Reopen the form to start again.`);
  const push = await run('git', ['push', '--set-upstream', 'origin', `refs/heads/${branch}:refs/heads/${branch}`], {
    cwd,
    timeout: PUSH_MS,
  });
  if (!push.ok) return refuse('push_failed', `Couldn’t push ${branch}: ${push.stderr.trim().slice(0, 400) || 'git failed'}`);
  try {
    let target = base ? `refs/heads/${base}` : '';
    if (!target) {
      const info = await api(repo.org, repoPath(repo));
      if (!record(info) || typeof info.defaultBranch !== 'string' || !/^refs\/heads\/./.test(info.defaultBranch)) invalid();
      target = info.defaultBranch;
    }
    let made;
    try {
      made = await api(repo.org, `${repoPath(repo)}/pullrequests`, {
        method: 'POST',
        body: { sourceRefName: `refs/heads/${branch}`, targetRefName: target, title: title.trim(), description: body },
      });
    } catch (error) {
      // TF401179: an active pull request for the source and target already exists
      if (!(error instanceof AzureError) || error.status !== 409) throw error;
      const own = (
        await pages(
          repo,
          `${repoPath(repo)}/pullrequests?searchCriteria.status=active&searchCriteria.sourceRefName=${encodeURIComponent(`refs/heads/${branch}`)}`,
        )
      )
        .map((p) => pullRequest(p, repo, { needHead: false }))
        .find((p) => !p.isCrossRepository && p.headRefName === branch);
      if (own) return { status: /** @type {const} */ ('exists'), url: own.url };
      throw error;
    }
    return Number.isSafeInteger(made?.pullRequestId) && made.pullRequestId > 0
      ? { status: /** @type {const} */ ('created'), url: linkOf(repo, made.pullRequestId) }
      : refuse('no_url', 'Azure DevOps created the pull request but did not return its number. Use “Track pull request…” to attach it.');
  } catch (error) {
    if (error instanceof AzureError && error.auth) return refuse('azure_auth', error.message);
    return refuse('azure_failed', `Azure DevOps refused the pull request: ${/** @type {Error} */ (error).message}`);
  }
}

/** Why Azure DevOps would not complete the pull request, as a refusal the row can show. */
function mergeRefusal(/** @type {any} */ error) {
  if (error instanceof AzureError && error.auth) return refuse('azure_auth', error.message);
  const message = String(error instanceof Error ? error.message : error);
  // TF401192 and its kin: the source commit given is not the pull request's latest
  if (/lastMergeSourceCommit|TF401192|not the latest|has been updated/i.test(message)) return refuse('head_moved', HEAD_MOVED);
  if (/conflict/i.test(message)) return refuse('conflicts', message);
  // a blocking policy, a merge strategy the branch does not allow, or no permission to complete
  if ((error instanceof AzureError && [400, 403].includes(error.status)) || /policy|permission|not allowed/i.test(message))
    return refuse('protected', `Azure DevOps refused the merge: ${message}`);
  return refuse('azure_failed', message);
}

/** The merge strategy the branch allows: a merge commit when any is, else the first one its policy allows; null when none is. */
function strategyOf(/** @type {Record<string, unknown> | null} */ allowed) {
  if (!allowed) return STRATEGIES[0];
  // an older policy says only whether it squashes
  if (!STRATEGIES.some((s) => s.setting in allowed) && typeof allowed.useSquashMerge === 'boolean')
    return allowed.useSquashMerge ? STRATEGIES[1] : STRATEGIES[0];
  return STRATEGIES.find((s) => allowed[s.setting] === true) ?? null;
}

/**
 * Re-read the pull request, refuse a head other than `head` or anything the shared gate blocks, then complete it pinned
 * to that exact head (Azure DevOps's `lastMergeSourceCommit`), keeping its source branch. `current` retires the merge
 * before its write when the chat or its tracked PR changed.
 * @param {Run} run
 * @param {string} cwd
 * @param {string} url
 * @param {string} head the head commit the user's button was drawn for
 * @param {() => boolean} [current]
 */
async function mergePullRequest(run, cwd, url, head, current = () => true) {
  const of = pullRequestOf(url);
  if (!of || typeof head !== 'string' || !/^[0-9a-f]{40}$/i.test(head)) throw new Error('Invalid pull request merge request');
  const { repo, id } = of;
  let how;
  try {
    const { pr, strategies } = await readAzurePullRequest(run, cwd, url, false);
    if (pr.head !== head.toLowerCase()) return refuse('head_moved', HEAD_MOVED);
    const block = mergeBlock(pr, 'Azure DevOps');
    if (block) return refuse(block.reason, block.message);
    how = strategyOf(strategies);
  } catch (error) {
    return mergeRefusal(error);
  }
  if (!how)
    return refuse(
      'protected',
      'The branch’s merge-strategy policy allows no strategy MoPilot can use. Complete the pull request on Azure DevOps.',
    );
  if (!current()) return refuse('retired', 'The chat or its pull request changed. Nothing was merged.');
  /** @type {ReturnType<typeof refuse> | null} */
  let refusal = null;
  let unanswered = false;
  try {
    await api(repo.org, `${repoPath(repo)}/pullrequests/${id}`, {
      method: 'PATCH',
      body: {
        status: 'completed',
        lastMergeSourceCommit: { commitId: head.toLowerCase() },
        completionOptions: { mergeStrategy: how.strategy, deleteSourceBranch: false },
      },
      timeout: MERGE_MS,
    });
  } catch (error) {
    refusal = mergeRefusal(error);
    unanswered = error instanceof AzureError && error.status === 0;
  }
  // the call's answer is not the outcome: completion runs on after it. What Azure DevOps now says is.
  const state = await readPullRequest(run, cwd, url, false).then(
    (pr) => pr.state,
    (error) => (noteIgnored('read an Azure DevOps pull request after completing it', error), null),
  );
  if (state === 'MERGED') return { status: /** @type {const} */ ('merged'), method: how.method };
  if (refusal && !unanswered) return refusal;
  return {
    status: /** @type {const} */ ('accepted'),
    text: unanswered
      ? 'Azure DevOps didn’t answer the merge, so whether it merged isn’t known yet. Its row shows when it lands.'
      : 'Azure DevOps is completing the pull request. Its row shows when it lands.',
  };
}

module.exports = { createPullRequest, mergePullRequest, mergeRefusal, strategyOf };
