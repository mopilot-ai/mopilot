// A path a reply names (in inline code or a local link), resolved to the file or folder that is there: "~" is the home folder, a relative path is in the chat's folder.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { noteIgnored } = require('../ignored.cjs');
const { opensToRead } = require('../../shared/filePreview.mjs');

/** Longer than any real path: text this long is prose, not a path to stat. */
const MAX_PATH = 4096;
/** A stat that hasn't answered by now (a stalled network mount) reads as nothing there, so no link waits on it. */
const STAT_TIMEOUT_MS = 2000;

/**
 * Whether opening `real` only shows it. An app is a folder to the file system: one named `.app`, or any other bundle, which keeps
 * what it runs in `Contents`; a dot alone says nothing (`.github`, `socket.io`). A name without an extension (README, Makefile)
 * is text, unless it may be run.
 * @param {string} real
 * @param {import('node:fs').Stats} found
 * @param {(p: string) => Promise<import('node:fs').Stats>} stat
 */
async function onlyShows(real, found, stat) {
  if (!found.isDirectory()) return opensToRead(real) || (!path.extname(real) && !(found.mode & 0o111));
  if (/\.app$/i.test(real)) return false;
  return stat(path.join(real, 'Contents')).then(
    (inside) => !inside.isDirectory(),
    () => true,
  );
}

/**
 * The absolute path and kind of what `text` names, or null when nothing is there (or it can't be read, or it is
 * neither a file nor a folder). A relative path needs the chat's own absolute folder. `opens`: a click may open it; a script,
 * a program or an app is only shown in its folder, since whoever wrote the reply named it. Read off the file itself, not off
 * a link to it.
 * @param {unknown} text
 * @param {unknown} cwd
 * @param {string} [home]
 * @param {{ stat?: (p: string) => Promise<import('node:fs').Stats>; realpath?: (p: string) => Promise<string>; timeoutMs?: number }} [deps]
 * @returns {Promise<{ path: string; kind: 'file' | 'dir'; opens: boolean } | null>}
 */
async function resolveMessagePath(text, cwd, home = os.homedir(), deps = {}) {
  const { stat = fs.promises.stat, realpath = fs.promises.realpath, timeoutMs = STAT_TIMEOUT_MS } = deps;
  if (typeof text !== 'string' || !text || text.length > MAX_PATH || text.includes('\0')) return null;
  let p;
  if (/^~(?=$|[\\/])/.test(text)) p = path.join(home, text.slice(1));
  else if (path.isAbsolute(text)) p = text;
  else if (typeof cwd === 'string' && path.isAbsolute(cwd)) p = path.resolve(cwd, text);
  else return null;
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(resolve, timeoutMs, null);
  });
  /** @type {import('node:fs').Stats | null} */
  let found = null;
  let opens = false;
  try {
    found = await Promise.race([stat(p), late]);
    const real = found && (await Promise.race([realpath(p), late]));
    opens = !!found && !!real && (await Promise.race([onlyShows(real, found, stat), late])) === true;
  } catch (error) {
    // nothing there for a link to open; a missing path is the normal answer, other failures are recorded
    noteIgnored('look up a path a reply names', error, ['ENOENT', 'ENOTDIR']);
  }
  clearTimeout(timer);
  const kind = found?.isFile() ? 'file' : found?.isDirectory() ? 'dir' : null;
  if (!kind) return null;
  return { path: path.normalize(p).replace(/(.)[\\/]+$/, '$1'), kind, opens };
}

module.exports = { resolveMessagePath, MAX_PATH, STAT_TIMEOUT_MS };
