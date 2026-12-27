// A chat's earlier conversation as a file in the chat's own private folder, for an agent that has no MoPilot tool to read cut turns
// back with (a switch's handoff names the file). One file per chat, replaced at each switch, removed with the chat.
const crypto = require('node:crypto');
const path = require('node:path');
const { fs } = require('../platform/ports/fs.cjs');

/**
 * @param {object} o
 * @param {() => string} o.root the folder every chat's folder is in
 */
function createHandoffHistory({ root }) {
  // a chat id is never a path: the folder is named by its digest
  const dirOf = (/** @type {string} */ chatId) =>
    path.join(root(), crypto.createHash('sha256').update(String(chatId)).digest('hex').slice(0, 24));
  return {
    /** Where the chat's history file is (it need not exist yet). */
    pathOf: (/** @type {string} */ chatId) => path.join(dirOf(chatId), 'history.md'),
    /** Writes the file, readable by this user only. @returns {Promise<true>} */
    async write(/** @type {string} */ chatId, /** @type {string} */ text) {
      const dir = dirOf(chatId);
      await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
      const file = path.join(dir, 'history.md');
      // written beside it and renamed over it: an agent reading the old file never sees half of the new one
      const part = `${file}.${process.pid}.part`;
      await fs.promises.writeFile(part, text, { mode: 0o600 });
      await fs.promises.rename(part, file);
      return true;
    },
    /** Removes the chat's folder; one that is not there is removed already. */
    async remove(/** @type {string} */ chatId) {
      await fs.promises.rm(dirOf(chatId), { recursive: true, force: true });
    },
  };
}

module.exports = { createHandoffHistory };
