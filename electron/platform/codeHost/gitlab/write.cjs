// Create and merge GitLab merge requests through glab: push the branch and open its merge request, and merge one pinned to the head the user saw, after the shared gate, with named refusals.
const { gitlabMergeRequestUrl } = require('../../../../shared/pullRequest.mjs');
const { mergeBlock } = require('../../../../shared/prMergeGate.mjs');
const { currentBranch, safeRef } = require('../../prCreate.cjs');
const { noteIgnored } = require('../../../ignored.cjs');
const { readPullRequest, readMergeRequest } = require('./read.cjs');
const {
  api,
  call,
  said,
  brief,
  invalid,
  record,
  projectId,
  originProject,
  mergeRequestOf,
  mergeRequest,
  signInProblem,
  SIGN_IN,
  NO_ANSWER,
  NOT_GITLAB,
} = require('./glab.cjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */

const PUSH_MS = 120_000;
const MERGE_MS = 60_000;
const MAX_TITLE = 256;
const MAX_BODY = 60_000;
const HEAD_MOVED = 'The merge request has new commits since you looked. Review them, then merge again.';
/** A refusal with the sentence the window shows for it (`text`, written here: never a bare code or exit status). */
const refuse = (/** @type {string} */ reason, /** @type {string} */ text) => ({ status: /** @type {const} */ ('refused'), reason, text });

/**
 * Push `branch` and open its merge request into `base` (the project's default branch when empty). One that already
 * exists for the branch is its answer. Nothing is retried; the caller keeps the input.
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
  const project = await originProject(run, cwd);
  if (!project) return refuse('not_gitlab', NOT_GITLAB);
  const now = await currentBranch(run, cwd);
  if (now !== branch)
    return refuse('branch_changed', `The folder is now on ${now ?? 'a detached commit'}, not ${branch}. Reopen the form to start again.`);
  const push = await run('git', ['push', '--set-upstream', 'origin', `refs/heads/${branch}:refs/heads/${branch}`], {
    cwd,
    timeout: PUSH_MS,
  });
  if (!push.ok) return refuse('push_failed', `Couldn’t push ${branch}: ${brief(push.stderr, 'git failed')}`);
  try {
    let target = base;
    if (!target) {
      const info = await api(run, cwd, project, projectId(project));
      if (!record(info) || !safeRef(info.default_branch)) invalid();
      target = info.default_branch;
    }
    const made = await call(run, cwd, project, `${projectId(project)}/merge_requests`, {
      method: 'POST',
      fields: { source_branch: branch, target_branch: target, title: title.trim(), description: body },
    });
    if (made.ok) {
      /** @type {any} */
      let mr = null;
      try {
        mr = JSON.parse(made.stdout);
      } catch (error) {
        // answered with something other than JSON: said below as created, with no link
        noteIgnored('read glab merge request create output', error);
      }
      const url = gitlabMergeRequestUrl(mr?.web_url);
      return url
        ? { status: /** @type {const} */ ('created'), url }
        : refuse('no_url', 'GitLab created the merge request but did not return its link. Use “Track pull request…” to attach it.');
    }
    const text = said(made);
    if (/already exists/i.test(text)) {
      const open = await api(
        run,
        cwd,
        project,
        `${projectId(project)}/merge_requests?source_branch=${encodeURIComponent(branch)}&state=opened&per_page=20`,
      );
      // the project's own branch's: a fork's merge request from a branch of the same name is not this one
      const own = (Array.isArray(open) ? open : [])
        .map((/** @type {any} */ mr) => mergeRequest(mr, project))
        .find((mr) => !mr.isCrossRepository && mr.headRefName === branch);
      if (own) return { status: /** @type {const} */ ('exists'), url: own.url };
    }
    if (signInProblem(text)) return refuse('glab_auth', SIGN_IN);
    return refuse('glab_failed', `GitLab refused the merge request: ${brief(text, NO_ANSWER)}`);
  } catch (error) {
    return refuse(signInProblem(error.message) ? 'glab_auth' : 'glab_failed', error.message);
  }
}

/** Why glab could not read or merge, as a refusal the row can show. */
function glabRefusal(/** @type {string} */ text) {
  if (signInProblem(text)) return refuse('glab_auth', SIGN_IN);
  const message = brief(text, NO_ANSWER);
  // GitLab answers a `sha` that is not the source branch's head with 409
  if (/sha does not match|\(HTTP 409\)|409 conflict/i.test(text)) return refuse('head_moved', HEAD_MOVED);
  if (/conflict/i.test(text)) return refuse('conflicts', message);
  if (/\(HTTP 40[356]\)|40[356] (forbidden|method not allowed|not acceptable)|protected|cannot be merged|not allowed|approval/i.test(text))
    return refuse('protected', `GitLab refused the merge: ${message}`);
  return refuse('glab_failed', message);
}

/**
 * Whether this merge squashes: always or never when the project says so, else as the merge request's own squash
 * choice says (its author's checkbox), else the project's default.
 */
async function squashes(/** @type {Run} */ run, cwd, /** @type {import('./glab.cjs').Project} */ project, /** @type {any} */ mr) {
  const info = await api(run, cwd, project, projectId(project));
  if (!record(info) || typeof info.squash_option !== 'string' || typeof info.merge_method !== 'string') invalid();
  const option = info.squash_option;
  const squash = option === 'always' || (option !== 'never' && (typeof mr.squash === 'boolean' ? mr.squash : option === 'default_on'));
  return { squash, method: info.merge_method };
}

/**
 * Re-read the merge request, refuse a head other than `head` or anything the shared gate blocks, then merge that exact
 * head (GitLab's `sha`). `current` retires the merge before its write when the chat or its tracked PR changed.
 * @param {Run} run
 * @param {string} cwd
 * @param {string} url
 * @param {string} head the head commit the user's button was drawn for
 * @param {() => boolean} [current]
 */
async function mergePullRequest(run, cwd, url, head, current = () => true) {
  const of = mergeRequestOf(url);
  if (!of || typeof head !== 'string' || !/^[0-9a-f]{7,64}$/i.test(head)) throw new Error('Invalid pull request merge request');
  const { project, iid } = of;
  let how;
  try {
    const { pr, raw } = await readMergeRequest(run, cwd, url, false);
    if (pr.head !== head) return refuse('head_moved', HEAD_MOVED);
    const block = mergeBlock(pr, 'GitLab');
    if (block) return refuse(block.reason, block.message);
    how = await squashes(run, cwd, project, raw);
  } catch (error) {
    return glabRefusal(/** @type {any} */ (error).glab ?? error.message);
  }
  if (!current()) return refuse('retired', 'The chat or its pull request changed. Nothing was merged.');
  const merged = await call(run, cwd, project, `${projectId(project)}/merge_requests/${iid}/merge`, {
    method: 'PUT',
    fields: { sha: head },
    typed: { squash: String(how.squash) },
    timeout: MERGE_MS,
  });
  // the exit is not the answer: a merge can land although glab was killed at its time limit. What GitLab now says is.
  const state = await readPullRequest(run, cwd, url, false).then(
    (pr) => pr.state,
    () => null,
  );
  if (state === 'MERGED')
    return { status: /** @type {const} */ ('merged'), method: how.squash ? 'SQUASH' : how.method === 'ff' ? 'FAST_FORWARD' : 'MERGE' };
  if (!merged.ok) return glabRefusal(said(merged));
  return {
    status: /** @type {const} */ ('accepted'),
    text: 'GitLab accepted the merge, but the merge request is not merged yet (a merge train, or GitLab is still finishing). Its row shows when it lands.',
  };
}

module.exports = { createPullRequest, mergePullRequest, glabRefusal };
