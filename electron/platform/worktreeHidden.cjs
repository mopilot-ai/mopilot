// What `git status` does not list that removing a checkout would lose: changes git was told not to look at (`update-index --assume-unchanged` or `--skip-worktree`), and repositories kept inside it.
const fs = require('node:fs');
const path = require('node:path');
const { noteIgnored } = require('../ignored.cjs');

/** Paths handed to git in one command: well under any system's limit for a command line. */
const AT_ONCE = 100;
/** Folders read at a time when rebuilt ones are walked: the main thread is only held for what one step names. */
const READ_AT_ONCE = 16;
/** What a path that is not there answers. */
const GONE = ['ENOENT', 'ENOTDIR'];

/** Those of `paths` that are on disk under `dir`: a sparse checkout leaves whole folders out, and each is looked at once. */
function onDisk(/** @type {string} */ dir, /** @type {string[]} */ paths) {
  /** @type {Map<string, boolean>} */
  const folders = new Map();
  const found = [];
  for (const p of paths) {
    const parent = path.dirname(p);
    // with the separator, a file that stands where the folder was is no folder
    if (!folders.has(parent)) folders.set(parent, fs.existsSync(`${path.join(dir, parent)}${path.sep}`));
    if (!folders.get(parent)) continue;
    const stat = fs.lstatSync(path.join(dir, p), { throwIfNoEntry: false });
    if (stat) found.push({ path: p, stat });
  }
  return found;
}

/**
 * What the checkout at `dir` holds that `git status` can't tell, or null when that can't be read. `changed`: the flagged
 * files whose content on disk is not the index's (one that is not on disk, as in a sparse checkout, has nothing to
 * lose). `nested`: a repository is on disk in it, whose own commits and files nothing here checks: one checked out at a
 * gitlink of the index (with or without .gitmodules) or beside tracked files, which git never lists, or a submodule's git
 * folder kept with the checkout's, also once it is off the branch.
 * @param {(args: string[], cwd: string) => Promise<{ ok: boolean, stdout: string }>} git
 * @param {string} dir
 * @returns {Promise<{ changed: string[], nested: boolean } | null>}
 */
async function unlisted(git, dir) {
  // asked once for every file: "<tag> <mode> <object> <stage>\t<path>"; a small letter is assume-unchanged, `S` skip-worktree
  const all = await git(['ls-files', '-v', '-s', '-z'], dir);
  const modules = await git(['rev-parse', '--git-path', 'modules'], dir);
  if (!all.ok || !modules.ok) return null;
  const index = all.stdout.split('\0').flatMap((l) => {
    const entry = /^(\S) (\d+) (\w+) \d\t([^]*)$/.exec(l);
    return entry ? [{ tag: entry[1], mode: entry[2], object: entry[3], path: entry[4] }] : [];
  });
  const flagged = new Map(index.flatMap((e) => (/[a-zS]/.test(e.tag) ? [[e.path, e]] : [])));
  /** @type {string[]} */
  const changed = [];
  let nested = false;
  try {
    nested = (await holdsRepository(dir, index)) || (await entries(path.resolve(dir, modules.stdout.trim()))).length > 0;
    const there = onDisk(dir, [...flagged.keys()]);
    for (let i = 0; i < there.length; i += AT_ONCE) {
      const plain = [];
      for (const f of there.slice(i, i + AT_ONCE)) {
        const { mode, object } = /** @type {{ mode: string, object: string }} */ (flagged.get(f.path));
        if (f.stat.isFile() && mode.startsWith('100')) plain.push({ path: f.path, object });
        // a link's blob is its target; anything that took a file's or a link's place is a change
        else if (!(f.stat.isSymbolicLink() && mode === '120000' && (await sameLink(git, dir, f.path, object)))) changed.push(f.path);
      }
      if (!plain.length) continue;
      const hashed = await git(['hash-object', '--', ...plain.map((f) => f.path)], dir);
      if (!hashed.ok) return null;
      const objects = hashed.stdout.split('\n');
      for (const [n, f] of plain.entries()) if (objects[n] !== f.object) changed.push(f.path);
    }
  } catch (error) {
    noteIgnored('read what git does not list in a worktree', error);
    return null;
  }
  return { changed, nested };
}

/** What the folder `at` holds, nothing when it is not there. */
async function entries(/** @type {string} */ at) {
  try {
    return await fs.promises.readdir(at, { withFileTypes: true });
  } catch (error) {
    if (GONE.includes(/** @type {any} */ (error).code)) return [];
    throw error;
  }
}

/** Whether a folder of the index's (each one above a file, and each gitlink) has a `.git`; the root's is the checkout's own. */
async function holdsRepository(/** @type {string} */ dir, /** @type {{ mode: string, path: string }[]} */ index) {
  /** @type {Set<string>} */
  const folders = new Set();
  for (const e of index)
    for (let at = e.mode === '160000' ? e.path : path.dirname(e.path); at !== '.' && !folders.has(at); at = path.dirname(at))
      folders.add(at);
  const all = [...folders];
  for (let i = 0; i < all.length; i += AT_ONCE) {
    const found = all.slice(i, i + AT_ONCE).map((p) =>
      fs.promises.lstat(path.join(dir, p, '.git')).then(
        () => true,
        (error) => {
          if (GONE.includes(error.code)) return false;
          throw error;
        },
      ),
    );
    if ((await Promise.all(found)).includes(true)) return true;
  }
  return false;
}

/** What git writes into its log of HEAD for a clone and for moves to what is there; a command that makes a commit writes its own name. */
const MOVES = /^(?:clone: from |checkout: moving from |reset: moving to |(?:merge|pull)\b.*: Fast-forward$)/;
const STEP = /^([0-9a-f]+) ([0-9a-f]+) [^\t]*\t(.*)$/;

/**
 * Whether nothing was committed in a repository since it was cloned: git's log of its HEAD goes back to the clone without a
 * gap (git drops old steps) and holds only moves. One with worktrees of its own has a HEAD in each.
 */
async function onlyMoved(git, gitDir, at) {
  const where = await git([gitDir, 'rev-parse', '--git-path', 'logs/HEAD', '--git-path', 'worktrees'], at);
  const [head, worktrees] = where.stdout.split('\n').map((p) => path.resolve(at, p));
  let log = '';
  try {
    if (!fs.existsSync(worktrees)) log = await fs.promises.readFile(head, 'utf8');
  } catch (error) {
    noteIgnored("read a nested repository's log of HEAD", error, GONE);
  }
  let last = '';
  for (const line of log.trimEnd().split('\n')) {
    const [, from, to, why = ''] = STEP.exec(line) ?? [];
    if (!MOVES.test(why) || (last ? from !== last : !why.startsWith('clone: '))) return false;
    last = to;
  }
  return true;
}

/** Whether the repository holds commits a person could lose with it: ones no remote of its own has, unless they came with the clone. */
async function ownCommits(git, gitDir, at) {
  const beyond = async (/** @type {string[]} */ ...refs) =>
    (await git([gitDir, 'rev-list', '--count', ...refs, '--not', '--remotes'], at)).stdout.trim() !== '0';
  if (!(await beyond('--all'))) return false;
  // a build tool checks out a tag that is on no branch, or fetches one commit alone: then only a tag or HEAD has it
  return (await beyond('--exclude=refs/tags/*', '--glob=refs/*')) || !(await onlyMoved(git, gitDir, at));
}

/**
 * The repositories in `folders` of the checkout at `dir` (the ignored ones a build makes again) that hold commits no
 * remote of their own has, a detached HEAD's and a stash's among them; a build tool's own clone does not. One that can't
 * be read counts, and so does a folder that can't. Links are not followed.
 * @param {(args: string[], cwd: string) => Promise<{ ok: boolean, stdout: string }>} git
 * @param {string} dir
 * @param {string[]} folders relative to `dir`
 */
async function lostRepositories(git, dir, folders) {
  /** @type {string[]} */
  const lost = [];
  const read = (/** @type {string} */ folder) =>
    entries(path.join(dir, folder)).catch((error) => {
      noteIgnored('look for repositories in a folder a build makes again', error);
      lost.push(folder);
      return [];
    });
  const next = [...folders];
  while (next.length) {
    const some = next.splice(-READ_AT_ONCE);
    const held = await Promise.all(some.map(read));
    for (const [n, folder] of some.entries())
      for (const e of held[n]) {
        if (e.name !== '.git') {
          if (e.isDirectory()) next.push(`${folder}/${e.name}`);
          continue;
        }
        const at = path.join(dir, folder);
        // its .git by name: with a broken one git would answer for the checkout around it
        if (await ownCommits(git, `--git-dir=${path.join(at, '.git')}`, at)) lost.push(folder);
      }
  }
  return lost.sort();
}

async function sameLink(git, dir, file, object) {
  const blob = await git(['cat-file', 'blob', object], dir);
  return blob.ok && blob.stdout === fs.readlinkSync(path.join(dir, file));
}

module.exports = { unlisted, lostRepositories, AT_ONCE };
