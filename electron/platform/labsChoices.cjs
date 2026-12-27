// The person's Labs choices, kept in userData/labs.json on this Mac: only keys in the Labs list (shared/labs.mjs) are ever read or written, and only the app's own windows can change them.
const fs = require('node:fs');
const { writeAtomic } = require('./fsutil.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { cleanChoices, isLabsKey } = require('../../shared/labs.mjs');

/**
 * @param {{ file: string, fsOps?: typeof fs }} o
 */
function createLabsChoices({ file, fsOps = fs }) {
  /** @type {Record<string, boolean>} */
  let choices = {};
  try {
    choices = cleanChoices(JSON.parse(fsOps.readFileSync(file, 'utf8')));
  } catch (error) {
    // no file yet, or one that does not parse: no choices, so every build default stands
    noteIgnored('read the Labs choices', error, ['ENOENT']);
  }
  return {
    /** A copy of the choices held now. */
    get: () => ({ ...choices }),
    /**
     * Records the choice for one Labs key; any other key is refused and nothing is written.
     * @returns {boolean} whether it was stored
     */
    set(key, on) {
      if (!isLabsKey(key) || typeof on !== 'boolean') return false;
      const next = { ...choices, [key]: on };
      writeAtomic(file, JSON.stringify(next, null, 2), fsOps);
      choices = next;
      return true;
    },
  };
}

module.exports = { createLabsChoices };
