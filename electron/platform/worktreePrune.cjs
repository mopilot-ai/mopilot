// Which managed worktree holders to prune past the auto-delete limit, and why one is kept (#3909). Built over platform/git.cjs's
// primitives (injected: git.cjs owns them, and this module would otherwise require it back).
const fs = require('node:fs');
const path = require('node:path');
const { noteIgnored } = require('../ignored.cjs');
const { touchesRealRootUnderTest } = require('./realWorktreeRoot.cjs');
const { unlisted, lostRepositories } = require('./worktreeHidden.cjs');

/** Ignored folders a checkout rebuilds by itself: the only ignored content a holder may have and still be pruned. */
const REBUILDABLE = new Set([
  ...['node_modules', 'dist', 'build', 'target', '.turbo', '.next', '__pycache__', '.DS_Store', '.venv', '.pytest_cache'],
  ...['.mypy_cache', '.ruff_cache', '.vite', '.parcel-cache', '.svelte-kit', '.nuxt', '.eslintcache'],
]);
/** Those whose tool writes a .gitignore inside: a project that doesn't ignore them has git name what they hold instead. */
const SELF_IGNORED = new Set(['.venv', '.pytest_cache', '.mypy_cache', '.ruff_cache']);

/** Whether an ignored path is rebuilt by itself. @param {string} p as git names it, without a trailing slash */
const rebuildable = (p) => REBUILDABLE.has(path.basename(p)) || p.split('/').some((part) => SELF_IGNORED.has(part));

/**
 * What `git status --porcelain -z --ignored=matching` lists that a removed checkout would take with it: the changed or
 * untracked paths, the ignored ones that are not rebuilt by themselves (scratch, logs and local data there are gone for
 * good), and the folders among those that are, which may still hold a repository.
 * @param {string} stdout
 */
function localChanges(stdout) {
  /** @type {{ changed: string[], ignored: string[], rebuilt: string[] }} */
  const out = { changed: [], ignored: [], rebuilt: [] };
  const entries = stdout.split('\0');
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e) continue;
    const p = e.slice(3).replace(/\/$/, '');
    if (!e.startsWith('!! ')) out.changed.push(p);
    else if (!rebuildable(p)) out.ignored.push(p);
    // git ends a folder's name with a slash, and a link's to one without
    else if (e.endsWith('/')) out.rebuilt.push(p);
    // a rename or copy is followed by the path it came from
    if (/^(?:[RC].|.[RC]) /.test(e)) i++;
  }
  return out;
}

/**
 * Why a holder may not be pruned (anything but clean git worktrees in it), or null (#3909); archiving with "Delete branch
 * on archive" asks the same (worktreeArchive.cjs).
 * @param {{ path: string, worktrees: { path: string }[] }} h
 * @param {(args: string[], cwd: string) => Promise<{ ok: boolean, stdout: string }>} git
 * @param {string} MARKER the holder's marker file name
 */
async function whyKeptHolder(h, git, MARKER) {
  const managed = new Set(h.worktrees.map((w) => path.basename(w.path)));
  let children = [];
  try {
    children = fs.readdirSync(h.path).filter((name) => name !== MARKER);
  } catch (error) {
    noteIgnored('read a worktree holder folder', error, ['ENOENT', 'ENOTDIR']);
    return 'its folder could not be read';
  }
  if (children.some((name) => !managed.has(name) || !fs.existsSync(path.join(h.path, name, '.git'))))
    return 'it holds other files or folders';
  for (const w of h.worktrees) {
    const s = await git(['status', '--porcelain', '-z', '--untracked-files=normal', '--ignored=matching'], w.path);
    if (!s.ok) return `unreadable status in ${path.basename(w.path)}`;
    const local = localChanges(s.stdout);
    if (local.changed.length) return `uncommitted changes in ${path.basename(w.path)}`;
    if (local.ignored.length) return `ignored files that are not rebuildable in ${path.basename(w.path)}`;
    const hidden = await unlisted(git, w.path);
    if (!hidden) return `unreadable status in ${path.basename(w.path)}`;
    if (hidden.changed.length) return `uncommitted changes in ${path.basename(w.path)}`;
    if (hidden.nested || (await lostRepositories(git, w.path, local.rebuilt)).length) return `a repository inside ${path.basename(w.path)}`;
  }
  return null;
}

/**
 * @param {{ git: (args: string[], cwd: string) => Promise<{ ok: boolean, stdout: string }>, listWorktrees: (root: string) => any[],
 *   removeWorktree: (wt: any) => Promise<boolean>, marker: string, canonical: (p: string) => string }} d
 */
function createPruner(d) {
  const { git, listWorktrees, removeWorktree, marker: MARKER, canonical } = d;
  /**
   * Which units (managed holder folders: `path`, `createdAt`) to delete so at most `limit` remain: oldest first, never
   * one a chat is still using (`keep`: chat cwds, the unit itself or anything under it) and never one `dirty` says to keep.
   */
  function pruneCandidates(units, limit, keep, dirty) {
    return pastLimit(units, limit).filter((u) => !inUse(u, keep) && !dirty(u));
  }
  /** The units beyond the newest `limit` (a bad limit means 15, never below 1), oldest last. */
  const pastLimit = (units, limit) =>
    [...units].sort((a, b) => b.createdAt - a.createdAt).slice(Math.max(1, Math.floor(Number(limit) || 15)));
  /** Whether a chat works in the unit: its cwd is the unit's folder or under it. */
  const inUse = (u, keep) => {
    // the same folder under a symlink or another case (macOS) is the same folder
    const at = canonical(u.path);
    return keep.some((c) => {
      const cwd = canonical(c);
      return cwd === at || cwd.startsWith(at + path.sep);
    });
  };

  /** The managed worktrees of `list`, grouped by holder folder: a holder is one unit, however many folders it holds. */
  function holdersOf(list) {
    const byDir = new Map();
    for (const w of list) {
      const dir = path.dirname(w.path);
      const h = byDir.get(dir) ?? { path: dir, createdAt: w.createdAt, worktrees: [] };
      h.worktrees.push(w);
      byDir.set(dir, h);
    }
    return [...byDir.values()];
  }

  /**
   * Delete the oldest holders past `limit`. Only a holder of clean git worktrees nobody works in goes; one with any
   * other file or folder, a dirty or unreadable worktree, or a chat working in it (even from a sibling folder) is kept.
   * `log` gets one line for each holder pruned or kept back, with the reason (#3909).
   * @param {string} root
   * @param {number} limit
   * @param {string[]} [keep] chat cwds
   * @param {(line: string) => void} [log]
   * @returns {Promise<string[]>} the worktree paths removed
   */
  async function pruneWorktrees(root, limit, keep = [], log = () => undefined) {
    if (touchesRealRootUnderTest(root)) {
      log(`worktree prune of ${root} refused: a test must never prune the real worktree root`);
      return [];
    }
    const holders = holdersOf(listWorktrees(root));
    if (holders.length <= Math.max(1, Math.floor(Number(limit) || 15))) return [];
    const removed = [];
    for (const h of pastLimit(holders, limit)) {
      const reason = (await whyKeptHolder(h, git, MARKER)) ?? (inUse(h, keep) ? 'a chat works in it' : null);
      if (reason) {
        log(`worktree holder ${h.path} kept: ${reason}`);
        continue;
      }
      let all = true;
      for (const w of h.worktrees)
        if (await removeWorktree(w)) removed.push(w.path);
        else all = false;
      log(
        all
          ? `worktree holder ${h.path} pruned: over the limit of ${limit}, clean and unused`
          : `worktree holder ${h.path} kept: git could not remove every worktree`,
      );
    }
    return removed;
  }

  return { pruneCandidates, pruneWorktrees };
}

module.exports = { createPruner, whyKeptHolder, localChanges, rebuildable };
