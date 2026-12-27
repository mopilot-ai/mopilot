// The finish button's git steps, over an injected runner so this Mac and a machine's Host can run the same ones: what the repository stands at, a new branch, push and pull. Nothing here forces a push or rewrites history.
const { safeRef } = require('./prCreate.cjs');
const { pushRejected, pushHookOutput } = require('../../shared/finishFlow.mjs');
const { defaultBranchOf } = require('../../shared/gitBranchOps.mjs');

/** @typedef {(cmd: string, args: string[], opts: { cwd: string, timeout: number }) => Promise<{ ok: boolean, stdout: string, stderr: string }>} Run */

const GIT_MS = 10_000;
const NET_MS = 120_000;
/** A push waits for the repository's own pre-push hook too, which may run its tests. */
const PUSH_MS = 5 * 60_000;
const brief = (/** @type {string} */ text, /** @type {string} */ fallback) =>
  text.trim().split('\n').slice(-3).join(' ').slice(0, 300) || fallback;

/**
 * Where the folder's branch stands. Null on a detached head or outside a repository (the button then only commits).
 * @param {Run} run @param {string} cwd
 */
async function readState(run, cwd) {
  const git = (/** @type {string[]} */ args) => run('git', args, { cwd, timeout: GIT_MS });
  const head = await git(['rev-parse', '--abbrev-ref', 'HEAD']);
  const branch = head.ok ? head.stdout.trim() : '';
  if (!branch || branch === 'HEAD') return null;
  const [remotes, trunk, up] = await Promise.all([
    git(['remote']),
    defaultBranchOf(git, cwd),
    git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']),
  ]);
  // with nothing of origin's here yet, the usual names of a trunk are one
  const defaultBranch = safeRef(trunk) ? trunk : branch === 'main' || branch === 'master' ? branch : null;
  let ahead = 0;
  let behind = 0;
  if (up.ok) {
    const counts = await git(['rev-list', '--left-right', '--count', '@{upstream}...HEAD']);
    const [b, a] = counts.ok ? counts.stdout.trim().split(/\s+/).map(Number) : [Number.NaN, Number.NaN];
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    [behind, ahead] = [b, a];
  }
  const beyond =
    defaultBranch && branch !== defaultBranch ? await git(['rev-list', '--count', `refs/remotes/origin/${defaultBranch}..HEAD`]) : null;
  return {
    branch,
    defaultBranch,
    upstream: up.ok ? up.stdout.trim() : null,
    ahead,
    behind,
    // commits the remote's default branch lacks: with none there is nothing to publish or to open a pull request from
    own: beyond?.ok ? Number(beyond.stdout.trim()) : null,
    hasRemote: remotes.ok && remotes.stdout.trim().length > 0,
  };
}

/**
 * Switch to a new branch named `name` (a number is added when the name is taken), taking the uncommitted changes along.
 * @param {Run} run @param {string} cwd @param {unknown} name
 * @returns {Promise<{ ok: true, branch: string } | { ok: false, text: string }>}
 */
async function startBranch(run, cwd, name) {
  if (!safeRef(name)) return { ok: false, text: 'The branch name is not valid.' };
  const git = (/** @type {string[]} */ args) => run('git', args, { cwd, timeout: GIT_MS });
  for (let n = 1; n <= 20; n++) {
    const candidate = n === 1 ? String(name) : `${name}-${n}`;
    const valid = await git(['check-ref-format', '--branch', candidate]);
    if (!valid.ok) return { ok: false, text: 'The branch name is not valid.' };
    if ((await git(['rev-parse', '-q', '--verify', `refs/heads/${candidate}`])).ok) continue;
    const made = await git(['switch', '-c', candidate]);
    return made.ok
      ? { ok: true, branch: candidate }
      : { ok: false, text: `Couldn’t create ${candidate}: ${brief(made.stderr, 'git failed')}` };
  }
  return { ok: false, text: 'Every branch name tried is taken.' };
}

/** The folder is on another branch than the one the person was shown (switched in a terminal meanwhile): the step does nothing. */
const moved = (/** @type {string} */ branch, /** @type {unknown} */ shown) =>
  typeof shown === 'string' && shown !== branch ? `This folder is on ${branch} now. Nothing was changed.` : null;

/**
 * Push the current branch (publishing it when it has no upstream). Never forced: a remote that has moved on is `rejected`.
 * @param {Run} run @param {string} cwd @param {unknown} [shown] the branch the person was shown
 * @returns {Promise<{ ok: true } | { ok: false, rejected: boolean, text: string, hook?: string }>} `hook`: what a pre-push hook said when it stopped the push
 */
async function pushBranch(run, cwd, shown) {
  const state = await readState(run, cwd);
  if (!state) return { ok: false, rejected: false, text: 'The folder is not on a branch. Switch to a branch before pushing.' };
  const elsewhere = moved(state.branch, shown);
  if (elsewhere) return { ok: false, rejected: false, text: elsewhere };
  const r = await run('git', state.upstream ? ['push'] : ['push', '-u', 'origin', 'HEAD'], { cwd, timeout: PUSH_MS });
  if (r.ok) return { ok: true };
  const hook = pushHookOutput(r);
  if (hook) return { ok: false, rejected: false, text: 'A git hook stopped the push.', hook };
  const rejected = pushRejected(r.stderr);
  return {
    ok: false,
    rejected,
    text: rejected
      ? 'The remote has commits this branch lacks. Pull first.'
      : `Couldn’t push ${state.branch}: ${brief(r.stderr, 'git failed')}`,
  };
}

const UPSTREAM = '@{upstream}';
/** Git's marks of a merge, cherry-pick or revert the person has not concluded. */
const UNFINISHED = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'];

/**
 * Bring the branch up to its upstream. When both sides have commits they are joined as the user's git says (a merge, or
 * a rebase with pull.rebase), but only once a dry run found no conflict: a folder is never left half merged, and
 * conflicts are answered with the files they are in. A merge the person has not concluded is theirs: nothing is tried.
 * @param {Run} run @param {string} cwd @param {unknown} [shown] the branch the person was shown
 * @returns {Promise<{ ok: true } | { ok: false, text: string, conflicts?: string[] }>}
 */
async function pullBranch(run, cwd, shown) {
  const git = (/** @type {string[]} */ args, timeout = GIT_MS) => run('git', args, { cwd, timeout });
  const commitAt = async (/** @type {string} */ ref) => (await git(['rev-parse', '-q', '--verify', ref])).stdout.trim();
  const failed = (/** @type {{ stdout: string, stderr: string }} */ r) => ({
    ok: /** @type {const} */ (false),
    text: `Couldn’t pull: ${brief(r.stderr || r.stdout, 'git failed')}`,
  });
  const before = await readState(run, cwd);
  const elsewhere = before && moved(before.branch, shown);
  if (elsewhere) return { ok: false, text: elsewhere };
  for (const mark of UNFINISHED)
    if (await commitAt(mark)) return { ok: false, text: 'Finish the merge, cherry-pick or revert here first.' };
  const forward = await git(['pull', '--ff-only'], NET_MS);
  if (forward.ok) return { ok: true };
  const now = await readState(run, cwd);
  if (!now?.ahead || !now.behind) return failed(forward);
  // exit 1 with the conflicted files after the tree id; a git too old for the dry run answers with none
  const dry = await git(['merge-tree', '--write-tree', '--name-only', '--no-messages', 'HEAD', UPSTREAM]);
  const conflicts = dry.ok ? [] : dry.stdout.split('\n').filter(Boolean).slice(1);
  if (conflicts.length) return { ok: false, text: 'The remote’s commits conflict with this branch.', conflicts };
  if (!dry.ok) return { ok: false, text: 'The branches have diverged. Merge or rebase it in a terminal.' };
  const preference = (await git(['config', '--get', 'pull.rebase'])).stdout.trim();
  const rebases = preference !== '' && preference !== 'false';
  const joined = await git(rebases ? ['rebase', UPSTREAM] : ['merge', '--no-edit', UPSTREAM], NET_MS);
  if (joined.ok) return { ok: true };
  // stopped part way (a hook, a commit that conflicts on its own): back to where the branch was. A merge of anything
  // else, begun in a terminal while the remote was read, is the person's own and is left alone
  if (rebases || (await commitAt('MERGE_HEAD')) === (await commitAt(UPSTREAM))) await git([rebases ? 'rebase' : 'merge', '--abort']);
  return failed(joined);
}

module.exports = { readState, startBranch, pushBranch, pullBranch };
