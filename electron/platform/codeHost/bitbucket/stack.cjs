// Bitbucket Cloud pull request stacking with the user's token: validated parent choices in the same repository and serialized, cycle-safe destination-branch changes.
const { assertPrStackCurrent, parentSafety } = require('../../prStack.cjs');
const { api, pages, repoPath, pullRequestOf, pullRequest, assertOrigin } = require('./api.cjs');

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
    const of = pullRequestOf(url);
    if (!of) throw new Error('Enter a Bitbucket pull request URL.');
    const { repo, id } = of;
    assertPrStackCurrent(current);
    await read(assertOrigin(run, cwd), current);
    const raw = await read(api(`${repoPath(repo)}/pullrequests/${id}`), current);
    const pr = pullRequest(raw);
    if (pr.url !== url) throw new Error('Bitbucket returned another pull request. Retry to reload.');
    if (pr.state !== 'OPEN') throw new Error('Only an open pull request can be stacked.');
    const prs = (await read(pages(`${repoPath(repo)}/pullrequests?state=OPEN`, LIMIT), current)).map(pullRequest);
    if (prs.some((p) => p.state !== 'OPEN') || new Set(prs.map((p) => p.url)).size !== prs.length)
      throw new Error('Bitbucket returned an inconsistent stack. Retry to reload.');
    const unsafe = parentSafety(prs, pr.isCrossRepository ? null : pr.headRefName);
    return { pr, raw, parents: prs.filter((p) => p.url !== url && !p.isCrossRepository && !unsafe(p.headRefName)) };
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
      if (!of || !parent || parentUrl === url || parent.repo.path !== of.repo.path)
        throw new Error('Choose another pull request in the same repository.');
      // Re-read at execution time: picker data and an earlier queued edit are never authority for this write.
      const { pr, raw, parents } = await candidates(cwd, url, current);
      assertPrStackCurrent(current);
      const choice = parents.find((p) => p.url === parentUrl);
      if (!choice) throw new Error('That PR is closed, comes from a fork, or would create a stack cycle. Choose another PR.');
      if (pr.baseRefName === choice.headRefName) return;
      // Bitbucket's update clears what it is not sent: the title, description and reviewers go back as they are
      const reviewers = (Array.isArray(raw.reviewers) ? raw.reviewers : []).flatMap((/** @type {any} */ r) =>
        r && typeof r.uuid === 'string' ? [{ uuid: r.uuid }] : [],
      );
      await api(`${repoPath(of.repo)}/pullrequests/${of.id}`, {
        method: 'PUT',
        body: {
          title: pr.title,
          description: typeof raw.description === 'string' ? raw.description : '',
          reviewers,
          destination: { branch: { name: choice.headRefName } },
        },
      });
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
      // the picker's shape, as the GitHub provider's: no head hash or source repository
      const shown = ({ short: _short, source: _source, draft: _draft, ...p }) => p;
      return { pr: shown(pr), parents: parents.map(shown) };
    },
    stack,
  };
}

module.exports = { createStacker };
