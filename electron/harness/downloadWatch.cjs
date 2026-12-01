// Download progress for a script install: an installer that fetches its package silently into a fixed, known file is
// watched by that file's size (polled about once a second, stopped when the run ends, never failing it).
const { fs } = require('../platform/ports/fs.cjs');
const path = require('node:path');
const { noteIgnored } = require('../ignored.cjs');

/** How often the files are looked at. */
const POLL_MS = 1000;

/** @param {string} p a home-relative path written `~/...` @param {string} home */
const resolveHome = (p, home) => path.join(home, p.slice(2));

/**
 * Report the bytes downloaded so far into any of `files` (`~/` paths), as the largest of them. A file that was already
 * there when watching began counts only once it changes (an earlier run's leftover is not progress).
 * @param {{ files: string[], home: string, onBytes: (bytes: number) => void,
 *   stat?: (p: string) => Promise<{ size: number, mtimeMs: number } | null>,
 *   every?: (fn: () => void, ms: number) => () => void }} o
 * @returns {() => void} stops the watching
 */
function watchDownload({ files, home, onBytes, stat = defaultStat, every = defaultEvery }) {
  const paths = files.map((f) => resolveHome(f, home));
  /** @type {Map<string, number>} the change time each file had when watching began */
  const before = new Map();
  let stopped = false;
  let busy = false;
  let last = -1;
  const look = async (/** @type {boolean} */ first) => {
    if (busy || stopped) return;
    busy = true;
    try {
      let best = 0;
      for (const p of paths) {
        const s = await stat(p);
        if (!s) continue;
        if (first) before.set(p, s.mtimeMs);
        else if (before.get(p) !== s.mtimeMs || !before.has(p)) best = Math.max(best, s.size);
      }
      if (!stopped && !first && best > 0 && best !== last) {
        last = best;
        onBytes(best);
      }
    } catch (error) {
      noteIgnored('read an install download size', error);
    } finally {
      busy = false;
    }
  };
  void look(true);
  const cancel = every(() => void look(false), POLL_MS);
  return () => {
    stopped = true;
    cancel();
  };
}

/** A file's size and change time; null for one that is not there (yet). */
async function defaultStat(/** @type {string} */ p) {
  try {
    const { size, mtimeMs } = await fs.promises.stat(p);
    return { size, mtimeMs };
  } catch {
    return null;
  }
}

function defaultEvery(/** @type {() => void} */ fn, /** @type {number} */ ms) {
  const t = setInterval(fn, ms);
  t.unref?.();
  return () => clearInterval(t);
}

module.exports = { watchDownload, statFile: defaultStat, POLL_MS };
