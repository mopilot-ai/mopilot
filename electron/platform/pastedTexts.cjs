// Keeps a large paste the person attached as a text file in the app's data folder (owner-only), not the OS temp folder that macOS empties after three days; a sent message copies it into its chat's folder (chatPictures.cjs).
const crypto = require('node:crypto');
const path = require('node:path');
const { fs } = require('./ports/fs.cjs');
const { mkdirPrivate } = require('./privateFiles.cjs');
const { PASTE_MAX_BYTES } = require('../../shared/pastedText.mjs');

/** An unsent paste waits in a draft this long, then the next paste removes it. */
const PASTED_TEXT_KEEP_MS = 30 * 86_400_000;

/** A new paste's file name: two in the same millisecond get their own. @param {number} at */
const pastedTextName = (at) => `pasted-text-${at}-${crypto.randomBytes(3).toString('hex')}.txt`;

/**
 * @param {object} o
 * @param {() => string} o.root the folder the pastes are in (<userData>/pasted-text)
 * @param {() => number} [o.now]
 */
function createPastedTexts({ root, now = Date.now }) {
  /** Remove what no draft can still hold. */
  async function prune() {
    for (const name of await fs.promises.readdir(root())) {
      if (!name.startsWith('pasted-text-')) continue;
      const file = path.join(root(), name);
      let st;
      try {
        st = await fs.promises.stat(file);
      } catch (error) {
        // another paste's prune may remove it between the listing and this look
        if (/** @type {any} */ (error)?.code === 'ENOENT') continue;
        throw error;
      }
      if (st.mtimeMs < now() - PASTED_TEXT_KEEP_MS) await fs.promises.rm(file, { force: true });
    }
  }
  return {
    /** The file the text was written to (owner-only), or null when it is not text or is too big to attach. @param {unknown} text */
    async save(text) {
      if (typeof text !== 'string' || Buffer.byteLength(text) > PASTE_MAX_BYTES) return null;
      mkdirPrivate(root());
      await prune();
      const file = path.join(root(), pastedTextName(now()));
      await fs.promises.writeFile(file, text, { mode: 0o600 });
      return file;
    },
    /** Whether a file is one of these pastes. @param {unknown} file */
    owns(file) {
      if (typeof file !== 'string') return false;
      const rel = path.relative(root(), path.resolve(file));
      return !!rel && !/^(\.\.|[A-Za-z]:|[\\/])/.test(rel);
    },
  };
}

module.exports = { createPastedTexts, pastedTextName, PASTED_TEXT_KEEP_MS };
