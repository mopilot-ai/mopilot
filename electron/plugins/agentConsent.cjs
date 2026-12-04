// Whether the user let MoPilot add things to another agent's own settings: one answer per agent, kept beside the plugin store.
const path = require('node:path');
const { readJsonRecord, writeAtomic } = require('../platform/fsutil.cjs');

/** @typedef {'granted' | 'declined'} Decision */

/** @param {unknown} value @returns {value is Decision} */
const isDecision = (value) => value === 'granted' || value === 'declined';

/**
 * @param {{ dir: () => string }} o the folder the answers are kept in
 */
function createAgentConsent({ dir }) {
  const file = () => path.join(dir(), 'agent-consent.json');
  const read = () => readJsonRecord(file()) ?? {};
  return {
    /** The saved answer for `agent`, or null when it hasn't been asked (a file that can't be read asks again). */
    get(/** @type {string} */ agent) {
      const value = read()[agent];
      return isDecision(value) ? value : null;
    },
    set(/** @type {string} */ agent, /** @type {unknown} */ decision) {
      if (!isDecision(decision)) throw new Error(`Not an answer: ${String(decision)}`);
      writeAtomic(file(), `${JSON.stringify({ ...read(), [agent]: decision }, null, 2)}\n`);
    },
  };
}

module.exports = { createAgentConsent };
