// The total size of the saved turn traces: past the cap the oldest traces of all chats go first, never one that is being recorded or watched. Reads and deletes asynchronously, a trace at a time.
const path = require('node:path');
const { fs } = require('../../../platform/ports/fs.cjs');
const { noteIgnored } = require('../../../ignored.cjs');

/** What a trace occupies: the bytes its trace.json tells, else its files' sizes (a trace saved before sizes were told, or one that never finished). */
async function sizeOf(/** @type {string} */ dir) {
  try {
    const bytes = JSON.parse(await fs.promises.readFile(path.join(dir, 'trace.json'), 'utf8')).bytes;
    if (Number.isFinite(bytes) && bytes >= 0) return bytes;
  } catch (error) {
    // no trace.json (yet), or not readable: count the files
    noteIgnored('read the size of a browser turn trace', error, ['ENOENT']);
  }
  let total = 0;
  try {
    for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) total += await sizeOf(p);
      else total += (await fs.promises.stat(p)).size;
    }
  } catch (error) {
    noteIgnored('count the files of a browser turn trace', error, ['ENOENT']);
  }
  return total;
}

/**
 * Deletes the oldest traces under `base` (each chat's folder holds one folder per trace, named by its start time) until the
 * rest fit `cap` bytes.
 * @param {{ base: string, cap: number, keep: ReadonlySet<string> | (() => ReadonlySet<string>) }} o   keep: trace folders that stay whatever their size (a function is asked again before each delete)
 * @returns {Promise<number>} how many traces went
 */
async function evictOldest({ base, cap, keep }) {
  /** @type {{ id: string, dir: string, bytes: number }[]} */
  const all = [];
  let chats = [];
  try {
    chats = await fs.promises.readdir(base);
  } catch (error) {
    noteIgnored('list the chats with browser turn traces', error, ['ENOENT']);
  }
  for (const chat of chats) {
    try {
      for (const id of await fs.promises.readdir(path.join(base, chat))) {
        const dir = path.join(base, chat, id);
        all.push({ id, dir, bytes: await sizeOf(dir) });
      }
    } catch (error) {
      noteIgnored('list the browser turn traces of a chat', error, ['ENOENT', 'ENOTDIR']);
    }
  }
  let total = all.reduce((sum, t) => sum + t.bytes, 0);
  let gone = 0;
  for (const t of all.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    if (total <= cap) break;
    if ((typeof keep === 'function' ? keep() : keep).has(t.dir)) continue;
    try {
      await fs.promises.rm(t.dir, { recursive: true, force: true });
      total -= t.bytes;
      gone++;
    } catch (error) {
      noteIgnored('delete an old browser turn trace', error);
    }
  }
  return gone;
}

/**
 * Deletes every trace under `base` except those in `keep`, a trace at a time (an asynchronous delete each, so the main
 * process keeps running); a chat folder left empty goes too.
 * @param {{ base: string, keep: ReadonlySet<string> }} o   keep: trace folders that stay (being recorded, written, watched or saved as a GIF)
 * @returns {Promise<{ deleted: number, kept: number }>}
 */
async function deleteAllTraces({ base, keep }) {
  let deleted = 0;
  let kept = 0;
  let chats = [];
  try {
    chats = await fs.promises.readdir(base);
  } catch (error) {
    noteIgnored('list the chats with browser turn traces', error, ['ENOENT']);
  }
  for (const chat of chats) {
    const chatDir = path.join(base, chat);
    try {
      for (const id of await fs.promises.readdir(chatDir)) {
        const dir = path.join(chatDir, id);
        if (keep.has(dir)) {
          kept++;
          continue;
        }
        await fs.promises.rm(dir, { recursive: true, force: true });
        deleted++;
      }
      // not empty (a trace stays), or already gone: nothing to remove
      await fs.promises
        .rmdir(chatDir)
        .catch((/** @type {unknown} */ error) => noteIgnored('remove an empty trace folder', error, ['ENOTEMPTY', 'ENOENT']));
    } catch (error) {
      noteIgnored('delete the browser turn traces of a chat', error, ['ENOENT', 'ENOTDIR']);
    }
  }
  return { deleted, kept };
}

module.exports = { evictOldest, sizeOf, deleteAllTraces };
