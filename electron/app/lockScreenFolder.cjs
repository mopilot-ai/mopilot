// A chat's folder as Lock Screen triage judges paths against it: symbolic links are followed, so a name inside the folder that leads outside it, to a hidden or configuring file, or to a program is not one a notification may edit.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { safeEditPath } = require('../../shared/lockScreenFiles.mjs');

/** `file` with every link in its existing part followed; the part that does not exist yet is kept as named. Throws at a link that leads nowhere. */
function realOf(/** @type {string} */ file) {
  try {
    return fs.realpathSync(file);
  } catch {
    // a link that leads nowhere can be pointed anywhere: its name is not a place
    if (fs.lstatSync(file, { throwIfNoEntry: false })) throw new Error('A path that cannot be followed.');
    return path.join(realOf(path.dirname(file)), path.basename(file));
  }
}

/** Where `file` is inside `root`, with `/` between parts ('' for the root itself), or null outside it. */
function inside(/** @type {string} */ root, /** @type {string} */ file) {
  const rel = path.relative(root, file);
  return rel === '..' || rel.startsWith(`..${path.sep}`) ? null : rel.split(path.sep).join('/');
}

/** A file that can be run, or that has another name elsewhere, is not an ordinary file to edit; one not there yet is. */
function ordinary(/** @type {string} */ file) {
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  return !stat || (stat.isFile() && (stat.mode & 0o111) === 0 && stat.nlink === 1);
}

/**
 * @param {string | null} folder the chat's folder; none lets nothing be edited or run in a named folder
 * @returns {import('../../shared/lockScreenHold.mjs').Folder}
 */
function folderRules(folder) {
  /** The path asked for, relative to the folder as named and as it really is; null when either leaves it. */
  const place = (/** @type {string} */ file) => {
    if (!folder || file.startsWith('~')) return null;
    try {
      const base = path.resolve(folder);
      const root = realOf(base);
      const asked = path.resolve(base, file);
      const real = realOf(asked);
      const rel = inside(root, real);
      const name = inside(base, asked) ?? inside(root, asked);
      return rel === null || name === null ? null : { rel, name, real };
    } catch {
      return null;
    }
  };
  return {
    editable(file) {
      const at = place(file);
      return !!at && safeEditPath(at.rel) && safeEditPath(at.name) && ordinary(at.real);
    },
    within: (dir) => place(dir) !== null,
    readable(file, dir) {
      if (!folder) return null;
      const at = place(path.resolve(folder, dir ?? '', file));
      if (!at || at.rel.split('/').some((part) => part.startsWith('.'))) return null;
      const stat = fs.statSync(at.real, { throwIfNoEntry: false });
      if (stat?.isDirectory()) return 'directory';
      // a pipe or a device may never end; a file with another name may have it outside the folder
      return stat?.isFile() && stat.nlink === 1 ? 'file' : null;
    },
  };
}

module.exports = { folderRules };
