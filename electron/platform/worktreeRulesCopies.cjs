// Whether ignored files of a worktree are only copies of the project's own (worktreeCopy.cjs, a setup script): the cleanup rules don't count those as local work.
const nodeFs = require('node:fs/promises');
const path = require('node:path');
const { noteIgnored } = require('../ignored.cjs');

/** What is compared for one worktree at most: files and folders, and bytes. More than that stays. */
const MAX_ENTRIES = 500;
const MAX_BYTES = 20 * 1024 * 1024;

/**
 * Whether each of `names` under `dir` is what `repo` has at the same path: a file by size and bytes, a link by its
 * target, a folder by all it holds. Anything else, more than the limits, or a path that can't be read says no.
 * @param {string} repo the project's folder
 * @param {string} dir the worktree
 * @param {string[]} names paths relative to both
 * @returns {Promise<boolean>}
 */
async function sameAsProject(repo, dir, names, { io = nodeFs, maxEntries = MAX_ENTRIES, maxBytes = MAX_BYTES } = {}) {
  let entries = maxEntries;
  let bytes = maxBytes;
  const stack = [...names];
  try {
    const tree = await io.realpath(dir);
    while (stack.length) {
      if (entries-- <= 0) return false;
      const name = /** @type {string} */ (stack.pop());
      const mine = path.join(dir, name);
      const theirs = path.join(repo, name);
      // a project folder that leads back into the worktree would compare a file with itself
      const parent = await io.realpath(path.dirname(theirs));
      if (parent === tree || parent.startsWith(tree + path.sep)) return false;
      const [a, b] = await Promise.all([io.lstat(mine), io.lstat(theirs)]);
      if (a.isSymbolicLink() && b.isSymbolicLink()) {
        if ((await io.readlink(mine)) !== (await io.readlink(theirs))) return false;
      } else if (a.isDirectory() && b.isDirectory()) {
        for (const child of await io.readdir(mine)) stack.push(path.join(name, child));
      } else {
        if (!a.isFile() || !b.isFile() || a.size !== b.size) return false;
        bytes -= a.size;
        if (bytes < 0) return false;
        const [one, other] = await Promise.all([io.readFile(mine), io.readFile(theirs)]);
        if (!one.equals(other)) return false;
      }
    }
    return true;
  } catch (error) {
    noteIgnored("compare a worktree's ignored files with the project's", error, ['ENOENT', 'ENOTDIR']);
    return false;
  }
}

module.exports = { sameAsProject, MAX_ENTRIES, MAX_BYTES };
