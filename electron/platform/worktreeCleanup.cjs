// Settings → Git's worktree cleanup (#6219): what removing each worktree under the root would lose, read again right before it goes, and never one MoPilot didn't create or a chat works in. Branches are kept. Built over platform/git.cjs's primitives (injected).
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { noteIgnored } = require('../ignored.cjs');
const { dirSize, mapLimit } = require('./worktreeStorage.cjs');
const { localChanges } = require('./worktreePrune.cjs');
const { unlisted, lostRepositories } = require('./worktreeHidden.cjs');
const { touchesRealRootUnderTest } = require('./realWorktreeRoot.cjs');

/** Work git keeps in the checkout's admin folder while an operation is under way: dropped with the checkout. */
const IN_PROGRESS = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'BISECT_LOG'];
/** Ignored paths named in a row; the rest are counted. */
const NAMED = 5;
/** Entries read under a listed folder to notice a change in it. */
const WALKED = 20_000;

/**
 * @typedef {{ path: string, repo: string | null, branch: string | null, createdAt: number }} Listed
 * @typedef {'foreign' | 'inUse' | 'locked' | 'unknownChats'} Blocker
 * @typedef {{ kind: 'repoMissing' | 'unreadable' | 'operation' | 'submodules' } | { kind: 'uncommitted' | 'detached', count: number } |
 *   { kind: 'ignored', count: number, names: string[] }} Loss
 * @typedef {{ path: string, repo: string | null, branch: string | null, createdAt: number, blocker: Blocker | null, losses: Loss[],
 *   keys: string[], stamp: string }} Inspected `keys`: one per thing that would be lost; `stamp`: changes when any of them, or
 *   what is in them, does
 * @typedef {'removed' | 'gone' | 'changed' | 'failed' | Blocker} Outcome
 */

/** Sizes and times of `file`, or of what is under it: enough to notice that it was written to again. */
function traceOf(/** @type {string} */ file) {
  let count = 0;
  let bytes = 0;
  let newest = 0;
  const stack = [file];
  while (stack.length && count < WALKED) {
    const at = /** @type {string} */ (stack.pop());
    try {
      const s = fs.lstatSync(at);
      count++;
      if (s.isDirectory()) for (const name of fs.readdirSync(at)) stack.push(path.join(at, name));
      else (bytes += s.size), (newest = Math.max(newest, s.mtimeMs));
    } catch (error) {
      // a deleted file is a change git lists; one that vanished while read counts for nothing
      noteIgnored('read a file a worktree would lose', error, ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM']);
    }
  }
  return `${count}:${bytes}:${newest}`;
}

/**
 * @param {object} d
 * @param {(root: string) => Promise<Listed[]>} d.list every worktree under the root, those not MoPilot's with `repo` null
 * @param {(args: string[], cwd: string) => Promise<{ ok: boolean, stdout: string }>} d.git
 * @param {(wt: { path: string, repo: string }) => Promise<boolean>} d.remove removes one (its branch stays)
 * @param {(p: string) => unknown} d.adopted truthy for a checkout adopted in place
 * @param {() => Promise<string[] | null | undefined>} d.chatFolders every open chat's folder, null when that can't be told
 * @param {(p: string) => string} d.canonical
 * @param {(p: string) => Promise<{ bytes: number, truncated: boolean }>} [d.sizeOf]
 */
function createCleanup(d) {
  const sizeOf = d.sizeOf ?? dirSize;
  const under = (/** @type {string} */ dir, /** @type {string} */ p) => {
    const at = d.canonical(dir);
    const it = d.canonical(p);
    return it === at || it.startsWith(at + path.sep);
  };

  /** The admin folder the checkout's .git file names, or null when it is no linked worktree. */
  function adminOf(/** @type {string} */ dir) {
    try {
      const m = /^gitdir:[ \t]*(.+?)[ \t]*$/m.exec(fs.readFileSync(path.join(dir, '.git'), 'utf8'));
      return m ? path.resolve(dir, m[1]) : null;
    } catch (error) {
      // no .git file (EISDIR: a clone put there): not a worktree MoPilot made
      noteIgnored("read a worktree's .git file before cleaning it up", error, ['ENOENT', 'ENOTDIR', 'EISDIR']);
      return null;
    }
  }

  /**
   * Whether the checkout is the linked worktree MoPilot made for the project its holder's marker names: named after the
   * project, with git's record of it in that project pointing back at this folder (a copy's points at the original).
   */
  async function madeHere(/** @type {Listed} */ wt, /** @type {boolean} */ repoThere) {
    const admin = wt.repo ? adminOf(wt.path) : null;
    if (!wt.repo || !admin || d.adopted(wt.path) || path.basename(wt.path) !== path.basename(wt.repo)) return false;
    if (!repoThere) return under(wt.repo, admin);
    const common = await d.git(['rev-parse', '--git-common-dir'], wt.repo);
    // a project git can't read now: the marker and the .git file's own words are what is left
    if (!under(common.ok ? path.resolve(wt.repo, common.stdout.trim()) : wt.repo, admin)) return false;
    try {
      const back = fs.readFileSync(path.join(admin, 'gitdir'), 'utf8').trim();
      return d.canonical(path.resolve(admin, back)) === d.canonical(path.join(wt.path, '.git'));
    } catch (error) {
      // git's record of it is gone (pruned): broken, and shown as unreadable
      noteIgnored("read git's record of a worktree before cleaning it up", error, ['ENOENT', 'ENOTDIR']);
      return true;
    }
  }

  /** What removing `wt` would lose, and the evidence it was read from. */
  async function lossesOf(/** @type {Listed} */ wt, /** @type {boolean} */ repoThere, /** @type {boolean} */ deep) {
    /** @type {Loss[]} */
    const losses = [];
    /** @type {string[]} */
    const keys = [];
    const lose = (/** @type {Loss} */ loss, /** @type {string[]} */ ...of) => {
      losses.push(loss);
      keys.push(...(of.length ? of : [loss.kind]));
    };
    const done = (seen = '') => ({ losses, keys, seen });
    if (!repoThere) return lose({ kind: 'repoMissing' }), done();
    // every untracked file by name, whatever this repository's status settings say
    const status = await d.git(['status', '--porcelain', '-z', '--untracked-files=all', '--ignored=matching'], wt.path);
    if (!status.ok) return lose({ kind: 'unreadable' }), done();
    const hidden = await unlisted(d.git, wt.path);
    if (!hidden) return lose({ kind: 'unreadable' }), done();
    const { changed: listed, ignored, rebuilt } = localChanges(status.stdout);
    const changed = [...new Set([...listed, ...hidden.changed])];
    if (changed.length) lose({ kind: 'uncommitted', count: changed.length }, ...changed.map((p) => `changed:${p}`));
    if (ignored.length)
      lose({ kind: 'ignored', count: ignored.length, names: ignored.slice(0, NAMED) }, ...ignored.map((p) => `ignored:${p}`));
    const head = await d.git(['rev-parse', 'HEAD'], wt.path);
    const onBranch = await d.git(['symbolic-ref', '--quiet', 'HEAD'], wt.path);
    if (!onBranch.ok) {
      // a branch keeps its commits when the checkout goes; a detached HEAD's own commits have nothing else holding them
      const alone = await d.git(['rev-list', '--count', 'HEAD', '--not', '--branches', '--tags', '--remotes'], wt.path);
      const count = alone.ok ? Number(alone.stdout.trim()) : NaN;
      if (!Number.isFinite(count)) lose({ kind: 'unreadable' });
      else if (count) lose({ kind: 'detached', count }, `detached:${head.stdout.trim()}`);
    }
    const doing = await d.git(['rev-parse', ...IN_PROGRESS.flatMap((p) => ['--git-path', p])], wt.path);
    if (doing.ok && doing.stdout.split('\n').some((p) => p && fs.existsSync(path.resolve(wt.path, p)))) lose({ kind: 'operation' });
    const inside = deep ? await lostRepositories(d.git, wt.path, rebuilt) : [];
    if (hidden.nested || inside.length)
      lose({ kind: 'submodules' }, ...(hidden.nested ? ['submodules'] : []), ...inside.map((p) => `repository:${p}`));
    const traces = [...changed, ...ignored].map((p) => traceOf(path.join(wt.path, p)));
    return done(JSON.stringify([head.stdout, onBranch.stdout, status.stdout, traces]));
  }

  /** `deep`: also walk the folders a build makes again. @returns {Promise<Inspected>} */
  async function inspect(/** @type {Listed} */ wt, /** @type {string[] | null | undefined} */ chats, deep = true) {
    const repoThere = !!wt.repo && fs.existsSync(wt.repo);
    const ours = await madeHere(wt, repoThere);
    /** @type {Blocker | null} */
    let blocker = null;
    if (!ours) blocker = 'foreign';
    else if (!chats) blocker = 'unknownChats';
    else if (chats.some((c) => under(wt.path, c))) blocker = 'inUse';
    else if (fs.existsSync(path.join(/** @type {string} */ (adminOf(wt.path)), 'locked'))) blocker = 'locked';
    // another tool's checkout is not read any further
    const { losses, keys, seen } = ours ? await lossesOf(wt, repoThere, deep) : { losses: [], keys: [], seen: '' };
    const stamp = createHash('sha256')
      .update(JSON.stringify([wt.repo, keys, seen]))
      .digest('hex');
    return { path: wt.path, repo: wt.repo, branch: wt.branch, createdAt: wt.createdAt, blocker, losses, keys, stamp };
  }

  /**
   * Every open chat's folder: the window's (`seen`, with the chats only it has listed) and main's own records. Null when
   * either can't say.
   * @param {unknown} seen
   */
  async function openFolders(seen) {
    if (!Array.isArray(seen)) return null;
    try {
      const mine = await d.chatFolders();
      return mine ? [...mine, ...seen.filter((c) => typeof c === 'string' && path.isAbsolute(c))] : null;
    } catch (error) {
      noteIgnored('list every chat folder before cleaning up worktrees', error);
      return null;
    }
  }

  async function find(/** @type {string} */ root, /** @type {string} */ p) {
    return (await d.list(root)).find((wt) => d.canonical(wt.path) === d.canonical(p)) ?? null;
  }

  /** Every worktree under `root` with its size and what removing it would lose. */
  async function list(/** @type {string} */ root, /** @type {unknown} */ seen) {
    const found = await d.list(root);
    const chats = await openFolders(seen);
    return mapLimit(found, 4, async (wt) => {
      const [row, size] = await Promise.all([inspect(wt, chats), sizeOf(wt.path)]);
      return { ...row, bytes: size.bytes, truncated: size.truncated };
    });
  }

  /** One worktree as it is now, or null when it is not under `root` any more. */
  async function read(/** @type {string} */ root, /** @type {string} */ p, /** @type {unknown} */ seen) {
    const wt = await find(root, p);
    return wt ? inspect(wt, await openFolders(seen)) : null;
  }

  /** One just listed, as it is now: what `read` answers, without listing the root again and, unless `deep`, that walk. */
  const readListed = async (/** @type {Listed} */ wt, /** @type {unknown} */ seen, /** @type {boolean} */ deep) =>
    inspect(wt, await openFolders(seen), deep);

  /**
   * Remove one, as it is now: never a blocked one, and never with something to lose that is not among `confirmed` (the
   * keys the person was shown). A checkout git can't take back (its project gone, its records broken) is deleted as files.
   * @param {string} root
   * @param {string} p
   * @param {unknown} confirmed
   * @param {unknown} seen
   * @returns {Promise<Outcome>}
   */
  async function remove(root, p, confirmed, seen) {
    const wt = await find(root, p);
    if (!wt) return fs.existsSync(p) ? 'foreign' : 'gone';
    const row = await inspect(wt, await openFolders(seen));
    if (row.blocker) return row.blocker;
    const shown = new Set(Array.isArray(confirmed) ? confirmed : []);
    if (!row.keys.every((k) => shown.has(k))) return 'changed';
    const mine = { path: wt.path, repo: /** @type {string} */ (wt.repo) };
    if (await d.remove(mine)) return 'removed';
    if (!row.losses.some((l) => l.kind === 'repoMissing' || l.kind === 'unreadable') || touchesRealRootUnderTest(wt.path)) return 'failed';
    try {
      await fs.promises.rm(wt.path, { recursive: true, force: true });
    } catch (error) {
      noteIgnored('delete a worktree git cannot remove', error);
      return 'failed';
    }
    // with the checkout gone, this drops its holder folder and port block
    return (await d.remove(mine)) ? 'removed' : 'failed';
  }

  /**
   * @param {{ handle: (channel: string, fn: (...args: any[]) => unknown) => void }} ipcMain
   * @param {(root: unknown) => string | null} rootOf
   */
  function register(ipcMain, rootOf) {
    const text = (/** @type {unknown} */ p) => typeof p === 'string' && path.isAbsolute(p);
    ipcMain.handle('git:worktreeCleanupList', (_e, root, seen) => {
      const base = rootOf(root);
      return base ? list(base, seen) : [];
    });
    ipcMain.handle('git:worktreeCleanupRead', (_e, root, p, seen) => {
      const base = rootOf(root);
      return base && text(p) ? read(base, p, seen) : null;
    });
    ipcMain.handle('git:worktreeCleanupRemove', (_e, root, p, confirmed, seen) => {
      const base = rootOf(root);
      return base && text(p) ? remove(base, p, confirmed, seen) : 'foreign';
    });
  }

  return { list, read, readListed, remove, register };
}

module.exports = { createCleanup };
