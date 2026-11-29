// Gitea and Forgejo pull request stacking with the user's token: validated parent choices in the same repository and serialized, cycle-safe base-branch changes.
const { assertPrStackCurrent, parentSafety } = require('../../prStack.cjs');
const { api, pages, repoPath, pullRequestOf, pullRequest, assertOriginHost } = require('./api.cjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */

const LIMIT = 1000;
/** The picker's shape, as the GitHub provider's: no head, draft flag or source repository. */
const shown = (/** @type {ReturnType<typeof pullRequest>} */ { head: _head, draft: _draft, source: _source, ...p }) => p;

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
    const of = pullRequestOf(url);
    if (!of) throw new Error('Enter a Gitea or Forgejo pull request URL.');
    const { repo, number } = of;
    assertPrStackCurrent(current);
    await read(assertOriginHost(run, cwd, repo), current);
    const pr = pullRequest(await read(api(repo, `${repoPath(repo)}/pulls/${number}`), current), repo);
    if (pr.url !== url) throw new Error('Gitea returned another pull request. Retry to reload.');
    if (pr.state !== 'OPEN') throw new Error('Only an open pull request can be stacked.');
    const prs = (await read(pages(repo, `${repoPath(repo)}/pulls?state=open`, LIMIT), current)).map((p) => pullRequest(p, repo));
    if (prs.some((p) => p.state !== 'OPEN') || new Set(prs.map((p) => p.url)).size !== prs.length)
      throw new Error('Gitea returned an inconsistent stack. Retry to reload.');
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
      const of = pullRequestOf(url);
      const parent = pullRequestOf(parentUrl);
      if (!of || !parent || parentUrl === url || parent.repo.host !== of.repo.host || parent.repo.path !== of.repo.path)
        throw new Error('Choose another pull request in the same repository.');
      // Re-read at execution time: picker data and an earlier queued edit are never authority for this write.
      const { pr, parents } = await candidates(cwd, url, current);
      assertPrStackCurrent(current);
      const choice = parents.find((p) => p.url === parentUrl);
      if (!choice) throw new Error('That PR is closed, comes from a fork, or would create a stack cycle. Choose another PR.');
      if (pr.baseRefName === choice.headRefName) return;
      await api(of.repo, `${repoPath(of.repo)}/pulls/${of.number}`, { method: 'PATCH', body: { base: choice.headRefName } });
    });
    tail = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  };
  return {
    candidates: async (/** @type {string} */ cwd, /** @type {string} */ url, /** @type {() => boolean} */ current) => {
      const { pr, parents } = await candidates(cwd, url, current);
      return { pr: shown(pr), parents: parents.map(shown) };
    },
    stack,
  };
}

module.exports = { createStacker };
