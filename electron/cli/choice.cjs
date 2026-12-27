// Whether the user installed the `mopilot` command on this computer and edition, sealed with the system keychain in <userData>/cli-installed.json: the command line listens only while it says yes, a file that does not open is "not installed", and no agent tool or setting can write it.
const { fs } = require('../platform/ports/fs.cjs');
const path = require('node:path');
const { noteIgnored } = require('../ignored.cjs');
const { canEncrypt, sealSecret, readSecret } = require('../platform/secretFile.cjs');
const { writePrivate } = require('../platform/fsutil.cjs');

const FILE = 'cli-installed.json';
/** What the command line leaves in its folder while it is installed: taken away when the user removes it. */
const ENDPOINT_FILES = ['endpoint.json', 'token'];
/** What the sealed file says; a file that opens to anything else is not the user's choice. */
const SAID = 'installed';

/**
 * The choice: kept (sealed) after Install, gone after Remove. There is no "false" to write and nothing to read for someone
 * who never installed: the file is read only when it is there, so that person never touches the keychain. The seal is
 * what makes it the user's: a program that writes the file itself, in plain text or sealed with another key, is not believed.
 * Main alone writes it: it is no setting, so set_setting and every tool refuse it.
 * @param {{ userData: string, safeStorage?: import('../platform/secretFile.cjs').SafeStorage | null, files?: Pick<typeof fs, 'readFileSync' | 'rmSync'> }} o
 */
function cliChoice({ userData, safeStorage = null, files = fs }) {
  const file = path.join(userData, FILE);
  /** Whether the file is there at all (no read of it, no keychain). */
  const present = () => {
    try {
      files.readFileSync(file);
      return true;
    } catch (error) {
      const missing = /** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT';
      if (!missing) noteIgnored('read whether the command line is installed', error);
      return !missing;
    }
  };
  return {
    file,
    /** Whether this system can seal the choice: without a real keychain nothing is installed and nothing listens. */
    sealable: () => canEncrypt(safeStorage),
    /** Whether the user installed the command and has not removed it; a file that does not open is a no. */
    installed() {
      if (!present()) return false;
      try {
        const kept = readSecret(file, safeStorage);
        // an envelope an agent wrote in plain text is never the choice
        return !!kept && !kept.legacy && kept.value === SAID;
      } catch (error) {
        noteIgnored('open the command line choice; taken as not installed', error);
        return false;
      }
    },
    /** Keeps the choice whole or not at all (sealed, a temporary file renamed over it); throws when the system can't seal it. */
    set() {
      fs.mkdirSync(userData, { recursive: true, mode: 0o700 });
      writePrivate(file, sealSecret(safeStorage, SAID, 'the command line choice'));
    },
    /** Takes the choice away (Remove). */
    clear() {
      files.rmSync(file, { force: true });
    },
  };
}

/** Takes the token and the endpoint file away (the command line's folder keeps its audit log). */
function forgetEndpoint(/** @type {string} */ dir, files = fs) {
  for (const f of ENDPOINT_FILES) {
    try {
      files.rmSync(path.join(dir, f), { force: true });
    } catch (error) {
      noteIgnored('take away the command line endpoint files', error);
    }
  }
}

module.exports = { cliChoice, forgetEndpoint, ENDPOINT_FILES, FILE };
