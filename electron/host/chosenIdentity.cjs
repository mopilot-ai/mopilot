// The identity file a person typed for a machine (Add a machine's SSH options): `~/` is this Mac's home, and it must name a file here before ssh is run with it.
const os = require('node:os');
const path = require('node:path');
const { fs } = require('../platform/ports/fs.cjs');
const { HostError } = require('./interface.cjs');
const { validIdentity } = require('./sshKey.cjs');
const { NO_IDENTITY_FILE } = require('../../shared/host/installFailure.mjs');

/**
 * @param {unknown} typed
 * @param {string} [home]
 * @returns {string} the absolute path, or '' when none was typed
 */
function chosenIdentity(typed, home = os.homedir()) {
  const text = typeof typed === 'string' ? typed.trim() : '';
  if (!text) return '';
  const file = text.startsWith('~/') ? path.join(home, text.slice(2)) : text;
  // a path that is not there is an answer, not an error; one that cannot be read throws its own words
  // ssh expands `%` and `${…}` in a key path: such a path would not be the file checked here
  if (!validIdentity(file) || /%|\$\{/.test(file) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile())
    // no path in the words: userError drops paths, and the field under the message shows what was typed
    throw new HostError('bad_identity', NO_IDENTITY_FILE);
  return file;
}

module.exports = { chosenIdentity };
