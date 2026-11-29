// The code-host accounts the user connected with their own tokens (Bitbucket, Gitea, Azure DevOps): one safeStorage-encrypted file per account, read only in main, shown to the window as its last four characters.
const fs = require('node:fs');
const path = require('node:path');
const { readSecret, writeSecret } = require('../secretFile.cjs');
const { mkdirPrivate } = require('../privateFiles.cjs');
const { noteIgnored } = require('../../ignored.cjs');

/**
 * @typedef {{ provider: string, key: string, user: string | null, token: string, name: string | null }} Account
 *   `key` names what the token reaches: a host (`bitbucket.org`, `codeberg.org`) or a host and organization
 *   (`dev.azure.com/acme`); `name` is the account's own name, as the host answered it when the token was checked.
 */

const SUFFIX = '.token';
/** A key a file can be named by: a host and optional path, nothing that leaves the folder. */
const KEY = /^[a-z0-9][a-z0-9.-]*(?:\/[a-z0-9][\w.-]*)?$/;
const fileName = (/** @type {string} */ key) => `${encodeURIComponent(key)}${SUFFIX}`;

/**
 * The connected accounts in `dir`.
 * @param {{ dir: string, safe: any }} o
 */
function createTokenStore({ dir, safe }) {
  /** @returns {Account | null} */
  const read = (/** @type {string} */ file) => {
    try {
      const value = readSecret(path.join(dir, file), safe)?.value;
      const a = value ? JSON.parse(value) : null;
      return a && typeof a.provider === 'string' && typeof a.key === 'string' && typeof a.token === 'string' && a.token
        ? { provider: a.provider, key: a.key, user: typeof a.user === 'string' ? a.user : null, token: a.token, name: a.name ?? null }
        : null;
    } catch (error) {
      // another machine's keychain, or a file that is not ours: no account, never a crash
      noteIgnored('read a saved code-host token', error);
      return null;
    }
  };
  return {
    /** @param {string} key @returns {Account | null} */
    get: (key) => (KEY.test(key) ? read(fileName(key)) : null),
    /** Every account that can be read, by key. */
    list() {
      let files = [];
      try {
        files = fs.readdirSync(dir).filter((f) => f.endsWith(SUFFIX));
      } catch (error) {
        if (/** @type {any} */ (error)?.code !== 'ENOENT') noteIgnored('list the saved code-host tokens', error);
      }
      return files
        .sort()
        .map(read)
        .filter((a) => a !== null);
    },
    /** Keep `account` encrypted; throws when it cannot be (no OS key). @param {Account} account */
    save(account) {
      if (!KEY.test(account.key)) throw new Error('Not a code-host account key');
      mkdirPrivate(dir);
      writeSecret(path.join(dir, fileName(account.key)), JSON.stringify(account), safe, 'the token');
    },
    /** Forget the account for `key`. @param {string} key */
    remove(key) {
      if (KEY.test(key)) fs.rmSync(path.join(dir, fileName(key)), { force: true });
    },
  };
}

/** @type {ReturnType<typeof createTokenStore> | null} */
let store = null;
/** Main's store (ipc/codeHosts.cjs sets it); null before then, and every host then says it is not connected. */
const setTokenStore = (/** @type {typeof store} */ s) => (store = s);
/** The account for `key`, or null. @param {string} key */
const accountFor = (key) => store?.get(key) ?? null;

module.exports = { createTokenStore, setTokenStore, accountFor, KEY };
