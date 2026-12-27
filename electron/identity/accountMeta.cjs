// What the user says about each saved login (a name of their own, paused from automatic switching), saved per login (shared/accountMeta.mjs metaKey) so a restart remembers it. The account pools read it to leave a paused login out of their picks; windows read and change it over IPC.
const { createHash } = require('node:crypto');
const path = require('node:path');
const { fs } = require('../platform/ports/fs.cjs');
const { readStoreFile, writeAtomic } = require('../platform/fsutil.cjs');
const { isJsonRecord } = require('../../shared/jsonRecord.mjs');
const { noteIgnored } = require('../ignored.cjs');
const { metaKey, patchedMeta } = require('../../shared/accountMeta.mjs');

/** The saved file's shape; one written in another is read as empty. */
const VERSION = 1;

/** @typedef {import('../../shared/accountMeta.mjs').AccountMetaEntry} Entry */

class AccountMeta {
  /** @param {{ file: string, io?: typeof fs }} o */
  constructor({ file, io = fs }) {
    this.file = file;
    this.io = io;
    /** @type {Map<string, Entry> | null} read at first use */
    this.saved = null;
    /** @type {Map<string, string>} login slot key -> a digest of the account its notes are for (claim) */
    this.owners = new Map();
    /** Called with every entry after a change (main tells every window). @type {((list: Record<string, Entry>) => void) | null} */
    this.onChange = null;
  }

  /** @returns {Map<string, Entry>} */
  all() {
    if (this.saved) return this.saved;
    // names and pauses are the user's: a file that cannot be read is kept aside and the logins show as they were found
    const data = readStoreFile(this.file, 'the saved logins notes', isJsonRecord).data;
    const entries = data?.version === VERSION && isJsonRecord(data.entries) ? data.entries : {};
    const owners = data?.version === VERSION && isJsonRecord(data.owners) ? data.owners : {};
    this.owners = new Map(Object.entries(owners).flatMap(([key, v]) => (typeof v === 'string' ? [[key, v]] : [])));
    this.saved = new Map(
      Object.entries(entries).flatMap(([key, v]) => {
        const entry = isJsonRecord(v) ? patchedMeta(null, v) : null;
        return entry ? [[key, entry]] : [];
      }),
    );
    return this.saved;
  }

  /** @param {string} harness @param {string} account @returns {Entry | null} */
  get(harness, account) {
    return this.all().get(metaKey(harness, account)) ?? null;
  }

  /** Whether automatic switching and the fallback order skip this login. @param {string} harness @param {string} account */
  paused(harness, account) {
    return this.get(harness, account)?.paused === true;
  }

  /** The same, for a login's key (fallbackChain loginKey). @param {string} key */
  pausedKey(key) {
    return this.all().get(key)?.paused === true;
  }

  /**
   * Changes a login's name or pause; the entry that says nothing is dropped. A change that could not be written is undone
   * and refused, so a name never shows that the next start would not have.
   * @param {string} harness
   * @param {string} account
   * @param {{ name?: unknown, paused?: unknown }} patch
   * @returns {Record<string, Entry>} every entry, as the windows read them
   */
  set(harness, account, patch) {
    const key = metaKey(harness, account);
    const before = this.all().get(key);
    const next = patchedMeta(before, patch);
    if (next) this.all().set(key, next);
    else this.all().delete(key);
    try {
      this.write();
    } catch (error) {
      if (before) this.all().set(key, before);
      else this.all().delete(key);
      throw error;
    }
    this.onChange?.(this.list());
    return this.list();
  }

  /** The login is gone: so is what was said about it. @param {string} harness @param {string} account */
  forget(harness, account) {
    if (this.all().delete(metaKey(harness, account))) {
      this.keep();
      this.onChange?.(this.list());
    }
    return this.list();
  }

  /** A new record of the same account takes over an old one's notes; what the new one already says wins. @param {string} harness @param {string} from @param {string} to */
  move(harness, from, to) {
    const old = this.get(harness, from);
    if (!old) return;
    this.all().set(metaKey(harness, to), { ...old, ...this.get(harness, to) });
    this.all().delete(metaKey(harness, from));
    this.keep();
    this.onChange?.(this.list());
  }

  /**
   * Who a login slot holds now: the CLI's own login keeps one id whoever signs it in. When that is another account than
   * the last one seen there, the slot's notes are dropped and this answers true. Only a digest of `identity` is kept.
   * @param {string} harness
   * @param {string} account
   * @param {string} identity the harness's id for the account
   */
  claim(harness, account, identity) {
    this.all();
    const key = metaKey(harness, account);
    const owner = createHash('sha256').update(identity).digest('hex');
    const before = this.owners.get(key);
    if (before === owner) return false;
    this.owners.set(key, owner);
    const other = before !== undefined;
    const dropped = other && this.all().delete(key);
    this.keep();
    if (dropped) this.onChange?.(this.list());
    return other;
  }

  /** Writes a change main made itself, which holds for this run even when the file can't be written. */
  keep() {
    try {
      this.write();
    } catch (error) {
      noteIgnored('save the names and pauses of saved logins', error);
    }
  }

  /** @returns {Record<string, Entry>} */
  list() {
    return Object.fromEntries(this.all());
  }

  /** Throws when the file could not be written. */
  write() {
    const owners = this.owners.size ? { owners: Object.fromEntries(this.owners) } : {};
    writeAtomic(this.file, JSON.stringify({ version: VERSION, entries: this.list(), ...owners }), this.io);
  }
}

/** @type {Map<string, AccountMeta>} */
const opened = new Map();

/** The one store for a data folder, so the account pools, the fallback order and the IPC read the same entries. @param {string} userData */
function accountMetaFor(userData) {
  const file = path.join(userData, 'account-meta.json');
  let meta = opened.get(file);
  if (!meta) opened.set(file, (meta = new AccountMeta({ file })));
  return meta;
}

module.exports = { AccountMeta, accountMetaFor };
