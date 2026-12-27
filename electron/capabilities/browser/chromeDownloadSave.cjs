// Writes a download the agent began in the user's Chrome into the chat's downloads folder, from the slices MoPilot's extension reads through the tab (chrome-extension/src/downloads.mjs), so Chrome never shows its Save dialog for it.
//
// The extension's 'saving' report opens the file (a free name for the name Chrome proposed), each 'data' report adds a
// slice, 'saved' closes it, and the host tells the extension whether the file is whole (only then does Chrome's copy
// go). 'save_failed' (the extension gave up), a file that can't be opened, written or closed drop what was written,
// and Chrome's own download goes on. A file is never left half-written under its final name: a failed one is deleted.
// A slice that is not base64 is whole UTF-8 text (downloadSource.mjs CHUNK says why), so each decodes on its own.
const { fs } = require('../../platform/ports/fs.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { safeFileName } = require('./hostUtil.cjs');
const { holdDownloadPath } = require('./downloadName.cjs');
const { mkdirPrivate, PRIVATE_FILE } = require('../../platform/privateFiles.cjs');

/** @typedef {{ fd: number | null, file: string, release: () => void, failed: boolean }} Writer */

/** Downloads being written, per tab: download id -> its file. */
const writers = new WeakMap();

const writersOf = (/** @type {object} */ tab) => {
  let m = writers.get(tab);
  if (!m) writers.set(tab, (m = new Map()));
  return /** @type {Map<number, Writer>} */ (m);
};

/** Closes a writer's file, deletes it unless `keep` (or it could not be closed), and lets its name go. Returns whether it was kept. */
function finish(/** @type {Writer} */ w, keep) {
  if (w.fd != null)
    try {
      fs.closeSync(w.fd);
    } catch (error) {
      noteIgnored('close a Chrome download being saved', error);
      keep = false;
    }
  w.fd = null;
  if (!keep)
    try {
      fs.rmSync(w.file, { force: true });
    } catch (error) {
      noteIgnored('delete a Chrome download that was not saved', error);
    }
  w.release();
  return keep;
}

/**
 * Takes one save report of the extension for `tab`. Returns what became of the file: 'opened' (its path is `file`),
 * 'written', 'saved'; 'lost' (the extension sent all of it, but MoPilot could not write it: no file, and Chrome's own
 * download goes on); 'dropped' (the extension gave up, Chrome's own goes on); or null (no save of this download).
 * @param {object} tab
 * @param {{ id: number, state: string, filename?: string, url?: string, data?: string, base64?: boolean }} d
 * @param {string | null} dir the chat's downloads folder
 * @returns {{ outcome: 'opened' | 'written' | 'saved' | 'lost' | 'dropped', file: string } | null}
 */
function saveStep(tab, d, dir) {
  const mine = writersOf(tab);
  const w = mine.get(d.id);
  if (d.state === 'saving') {
    if (w) finish(w, false);
    const name = safeFileName(
      String(d.filename || '') ||
        String(d.url || '')
          .split(/[?#]/)[0]
          .split('/')
          .pop() ||
        'download',
    );
    let held = /** @type {{ file: string, release: () => void } | null} */ (null);
    try {
      if (!dir) throw new Error('no downloads folder for the chat');
      // what the agent downloads is the user's: only they can open the folder and the file (data-at-rest.md)
      mkdirPrivate(dir, fs);
      held = holdDownloadPath(dir, name);
      const fd = fs.openSync(held.file, 'wx', PRIVATE_FILE);
      mine.set(d.id, { fd, file: held.file, release: held.release, failed: false });
      return { outcome: 'opened', file: held.file };
    } catch (error) {
      noteIgnored('open a file for a Chrome download', error);
      held?.release();
      return null;
    }
  }
  if (!w) return null;
  if (d.state === 'data') {
    if (w.failed) return null;
    try {
      fs.writeSync(/** @type {number} */ (w.fd), Buffer.from(String(d.data ?? ''), d.base64 ? 'base64' : 'utf8'));
      return { outcome: 'written', file: w.file };
    } catch (error) {
      noteIgnored('write a Chrome download', error);
      w.failed = true;
      finish(w, false);
      return null;
    }
  }
  if (d.state === 'saved' || d.state === 'save_failed') {
    mine.delete(d.id);
    const kept = !w.failed && finish(w, d.state === 'saved'); // a failed one already deleted its file
    return { outcome: kept ? 'saved' : d.state === 'saved' ? 'lost' : 'dropped', file: w.file };
  }
  return null;
}

/** Drops every file still being written for `tab` (its connection went: no more slices will come). */
function abandonSaves(tab) {
  const mine = writers.get(tab);
  if (!mine) return;
  for (const w of mine.values()) finish(w, false);
  mine.clear();
}

/** Whether a report is one of the save steps (not a state of Chrome's own download). */
const isSaveStep = (/** @type {string} */ state) => ['saving', 'data', 'saved', 'save_failed'].includes(state);

/**
 * The folder the Chrome host writes a chat's saved downloads into (chromeHost.cjs downloadsDir): its downloads folder
 * where MoPilot saves them (`saves`: its own extension), else none.
 * @param {((chatId: string) => { downloads: string | null } | null) | null | undefined} folders
 * @param {boolean} saves
 * @returns {((chatId: string) => string | null) | undefined}
 */
const downloadsDirOf = (folders, saves) => (saves && folders ? (chatId) => folders(chatId)?.downloads ?? null : undefined);

/**
 * The chat's folders as the chrome_* tools name them: its upload folder, and its downloads folder only where MoPilot
 * saves the agent's downloads there (`saves`: its own extension); else Chrome saves where it always does (#1570).
 * @param {((chatId: string) => { uploads: string, downloads: string | null } | null) | null | undefined} folders
 */
const chromeFolders = (folders, saves = false) =>
  folders
    ? (chatId) => {
        const f = folders(chatId);
        return f && { uploads: f.uploads, downloads: saves ? f.downloads : null };
      }
    : null;

module.exports = { saveStep, abandonSaves, isSaveStep, downloadsDirOf, chromeFolders };
