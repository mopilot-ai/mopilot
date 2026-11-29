// GitLab merge request stacking through glab: validated parent choices in the same project and serialized, cycle-safe target-branch changes.
const { assertPrStackCurrent, parentSafety } = require('../../prStack.cjs');
const { api, call, failure, pages, projectId, mergeRequestOf, mergeRequest, assertOriginHost } = require('./glab.cjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */

const LIMIT = 1000;

/** One instance per main process: opposite-direction edits cannot validate the same old graph concurrently. */
function createStacker(/** @type {Run} */ run) {
  let tail = Promise.resolve();
  /** A read that is not this chat's any more answers nothing. */
  const read = async (/** @type {Promise<any>} */ answer, /** @type {() => boolean} */ current) => {
    const value = await answer;
    assertPrStackCurrent(current);
    return value;
  };
  const candidates = async (/** @type {string} */ cwd, /** @type {string} */ url, /** @type {() => boolean} */ current) => {
    const of = mergeRequestOf(url);
    if (!of) throw new Error('Enter a GitLab merge request URL.');
    const { project, iid } = of;
    assertPrStackCurrent(current);
    await read(assertOriginHost(run, cwd, project), current);
    const pr = mergeRequest(await read(api(run, cwd, project, `${projectId(project)}/merge_requests/${iid}`), current), project);
    if (pr.url !== url) throw new Error('GitLab returned another merge request. Retry to reload.');
    if (pr.state !== 'OPEN') throw new Error('Only an open pull request can be stacked.');
    const raw = await read(pages(run, cwd, project, `${projectId(project)}/merge_requests?state=opened`, LIMIT), current);
    const prs = raw.map((/** @type {any} */ mr) => mergeRequest(mr, project));
    if (prs.some((p) => p.state !== 'OPEN') || new Set(prs.map((p) => p.url)).size !== prs.length)
      throw new Error('GitLab returned an inconsistent stack. Retry to reload.');
    const unsafe = parentSafety(prs, pr.isCrossRepository ? null : pr.headRefName);
    return { pr, parents: prs.filter((p) => p.url !== url && !p.isCrossRepository && !unsafe(p.headRefName)) };
  };
  const stack = (
    /** @type {string} */ cwd,
    /** @type {string} */ url,
    /** @type {unknown} */ parentUrl,
    /** @type {() => boolean} */ current,
  ) => {
    const task = tail.then(async () => {
      const of = mergeRequestOf(url);
      const parent = mergeRequestOf(parentUrl);
      if (!of || !parent || parentUrl === url || parent.project.host !== of.project.host || parent.project.path !== of.project.path)
        throw new Error('Choose another pull request in the same repository.');
      // Re-read at execution time: picker data and an earlier queued edit are never authority for this write.
      const { pr, parents } = await candidates(cwd, url, current);
      assertPrStackCurrent(current);
      const choice = parents.find((p) => p.url === parentUrl);
      if (!choice) throw new Error('That PR is closed, comes from a fork, or would create a stack cycle. Choose another PR.');
      if (pr.baseRefName === choice.headRefName) return;
      const r = await call(run, cwd, of.project, `${projectId(of.project)}/merge_requests/${of.iid}`, {
        method: 'PUT',
        fields: { target_branch: choice.headRefName },
      });
      if (!r.ok) throw failure(r);
    });
    tail = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  };
  return { candidates, stack };
}

module.exports = { createStacker };
