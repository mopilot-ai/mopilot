// Sparse checkout for new worktrees: each project's saved folder presets, and narrowing a fresh worktree to one.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readJson, writeAtomic } = require('./fsutil.cjs');
const { realHomeUnderTest } = require('./worktreePorts.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { removeCheckout } = require('./worktreeRemoval.cjs');
const { sparseDirectories, sparsePresetProblem } = require('../../shared/vendor/orca-worktrees/sparsePresets.mjs');

/** @typedef {{ id: string, name: string, directories: string[] }} SparsePreset */

/** @param {{ file: () => string }} o */
function createSparseStore({ file }) {
  const read = () => {
    const raw = /** @type {any} */ (readJson(file()));
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? /** @type {Record<string, unknown>} */ (raw) : null;
  };
  /** The project's presets, by name; one the file holds wrongly is left out. */
  function list(/** @type {string} */ repo) {
    const found = read()?.[path.resolve(repo)];
    return (Array.isArray(found) ? found : [])
      .filter((p) => typeof p?.id === 'string' && typeof p.name === 'string' && sparseDirectories(p.directories)?.length)
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  function write(/** @type {string} */ repo, /** @type {SparsePreset[]} */ presets) {
    const target = file();
    // a test must never write the presets saved on this machine
    if (realHomeUnderTest(target)) return false;
    const data = read() ?? (fs.existsSync(target) ? null : {});
    // a file that can't be read holds other projects' presets: it is left for the person to mend
    if (!data) return false;
    if (presets.length) data[path.resolve(repo)] = presets;
    else delete data[path.resolve(repo)];
    try {
      writeAtomic(target, JSON.stringify(data));
      return true;
    } catch (error) {
      noteIgnored('save a sparse checkout preset', error);
      return false;
    }
  }
  return {
    list,
    /**
     * Add a preset, or replace the one with draft.id.
     * @param {string} repo @param {{ id?: string, name: string, directories: string[] }} draft
     * @returns {{ ok: true, preset: SparsePreset } | { ok: false, error: string }}
     */
    save(repo, draft) {
      const presets = list(repo);
      const problem = sparsePresetProblem(draft, presets);
      if (problem) return { ok: false, error: problem };
      const preset = {
        id: presets.some((p) => p.id === draft.id) ? /** @type {string} */ (draft.id) : crypto.randomUUID(),
        name: draft.name.trim(),
        directories: /** @type {string[]} */ (sparseDirectories(draft.directories)),
      };
      const saved = write(repo, [...presets.filter((p) => p.id !== preset.id), preset]);
      return saved ? { ok: true, preset } : { ok: false, error: "Couldn't save the preset." };
    },
    remove: (/** @type {string} */ repo, /** @type {string} */ id) =>
      write(
        repo,
        list(repo).filter((p) => p.id !== id),
      ),
  };
}

/** Beside the default worktree root, so every MoPilot build on this machine sees the same presets. */
const sparsePresets = createSparseStore({ file: () => path.join(os.homedir(), '.mopilot', 'sparse-presets.json') });

/** Where a branch records its folders: it outlives the worktree, so a restore narrows the new checkout the same way. */
const SPARSE_KEY = 'mopilot-sparse';
const BAD_FOLDERS = 'Use folders inside the repository.';
/** The folders agents and hooks read a project's settings from: a narrowed worktree keeps them, or its rules would be gone. */
const SETTINGS_FOLDERS = ['.agents', '.claude', '.codex', '.conductor', '.cursor', '.gemini', '.githooks', '.husky', '.opencode'];

/**
 * The folders to check out for a new worktree asked for with `wanted` (null or absent: all of them), with the chat's own
 * subfolder `sub`, so it exists there, and the settings folders at the root and above that subfolder.
 * @param {unknown} wanted @param {string} sub
 * @returns {{ ok: true, directories: string[] | null, asked: string[] } | { ok: false, error: string }}
 */
function sparseRequest(wanted, sub) {
  if (wanted == null) return { ok: true, directories: null, asked: [] };
  const asked = sparseDirectories(wanted);
  if (!asked?.length) return { ok: false, error: BAD_FOLDERS };
  const parts = sub ? sub.split('/') : [];
  const levels = ['', ...parts.map((_, i) => `${parts.slice(0, i + 1).join('/')}/`)];
  const settings = levels.flatMap((at) => SETTINGS_FOLDERS.map((name) => `${at}${name}`));
  return { ok: true, directories: [...new Set([...asked, ...(sub ? [sub] : []), ...settings])], asked };
}

/** @typedef {(args: string[], cwd: string) => Promise<{ ok: boolean, stdout?: string, stderr: string }>} Git */

/**
 * Check out, in a worktree added with --no-checkout, the repository's root files and these folders only (git's cone mode).
 * @param {Git} git @param {string} dir @param {string} branch @param {string[]} directories
 * @param {string[]} asked folders that must be on the branch: git would quietly check out nothing for a mistyped one
 * @returns {Promise<string | null>} why it failed, or null
 */
async function checkoutSparse(git, dir, branch, directories, asked) {
  for (const folder of asked) {
    const found = await git(['cat-file', '-t', `HEAD:${folder}`], dir);
    if (!found.ok || found.stdout?.trim() !== 'tree') return `sparse checkout failed: ${folder} isn't a folder on ${branch}.`;
  }
  for (const args of [
    ['sparse-checkout', 'init', '--cone'],
    ['sparse-checkout', 'set', '--', ...directories],
    // quietly: what is left on stderr is why it failed
    ['checkout', '--quiet', branch],
  ]) {
    const r = await git(args, dir);
    if (!r.ok) return `sparse checkout failed: ${r.stderr.trim()}`;
  }
  return null;
}

/** Whether git keeps a sparse checkout list for the worktree at `dir`. */
function everNarrowed(/** @type {string} */ dir) {
  try {
    const admin = /^gitdir:[ \t]*(.+?)[ \t]*$/m.exec(fs.readFileSync(path.join(dir, '.git'), 'utf8'))?.[1];
    return !!admin && fs.existsSync(path.resolve(dir, admin, 'info', 'sparse-checkout'));
  } catch (error) {
    noteIgnored("read a new worktree's .git file", error, ['ENOENT', 'ENOTDIR', 'EISDIR']);
    return false;
  }
}

/**
 * Record on a new worktree's branch what its checkout holds: its folders when it is narrowed (asked for, or copied by git
 * from a narrowed checkout it was made from), nothing otherwise, so an earlier worktree's record doesn't narrow a restore.
 */
async function recordSparse(
  /** @type {Git} */ git,
  /** @type {string} */ dir,
  /** @type {string} */ branch,
  /** @type {boolean} */ madeBranch,
) {
  // a new branch has no record, and a checkout that was never narrowed has no list: nothing to ask git
  if (madeBranch && !everNarrowed(dir)) return;
  const held = await git(['sparse-checkout', 'list'], dir);
  const directories = held.ok ? sparseDirectories((held.stdout || '').split('\n').filter(Boolean)) : null;
  const key = `branch.${branch}.${SPARSE_KEY}`;
  await git(directories?.length ? ['config', key, JSON.stringify(directories)] : ['config', '--unset-all', key], dir);
}

/** The folders a branch's worktree was narrowed to, or null for a full checkout. */
async function branchSparse(/** @type {Git} */ git, /** @type {string} */ repo, /** @type {string} */ branch) {
  const r = await git(['config', '--get', `branch.${branch}.${SPARSE_KEY}`], repo);
  if (!r.ok) return null;
  try {
    // a record may hold more folders than a person can pick (the settings ones): checked entry by entry
    const directories = JSON.parse(r.stdout || '').filter((/** @type {unknown} */ d) => sparseDirectories([d])?.length);
    return directories.length ? directories : null;
  } catch (error) {
    noteIgnored("read a branch's sparse checkout folders", error);
    return null;
  }
}

/**
 * Narrow a worktree just added with --no-checkout to `directories`. One that can't be narrowed is removed again, with
 * the branch it made; `left` is a checkout git couldn't take back.
 * @param {Git} git
 * @param {{ repo: string, dir: string, branch: string, directories: string[], asked?: string[], madeBranch: boolean }} o
 * @returns {Promise<{ error: string, left: boolean } | null>}
 */
async function narrowWorktree(git, { repo, dir, branch, directories, asked = [], madeBranch }) {
  const failed = await checkoutSparse(git, dir, branch, directories, asked);
  if (!failed) return null;
  const removed = await removeCheckout(dir, () => git(['worktree', 'remove', '--force', dir], repo), fs.promises);
  if (!removed.ok) return { error: `${failed}\nThe unfinished worktree is still at ${dir}.`, left: true };
  // a branch made for this worktree has no commits of anyone's
  if (madeBranch) await git(['branch', '-D', branch], repo);
  return { error: failed, left: false };
}

/** `git worktree add`'s switch for a checkout that is narrowed after it. */
const addFlags = (/** @type {string[] | null} */ directories) => (directories ? ['--no-checkout'] : []);

module.exports = { sparsePresets, createSparseStore, sparseRequest, branchSparse, recordSparse, narrowWorktree, addFlags };
