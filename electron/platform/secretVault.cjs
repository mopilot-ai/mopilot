// The secrets a person gave a chat: the values kept encrypted in one index (secretFile.cjs), each written for its agent to a
// 0600 file in the chat's private folder that goes 24 hours after its last use, and with the chat.
'use strict';
const crypto = require('node:crypto');
const path = require('node:path');
const { fs } = require('./ports/fs.cjs');
const { writeSecret, readSecret, SecretUnavailableError } = require('./secretFile.cjs');
const { writePrivate } = require('./fsutil.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { redactor: appRedactor, formsOf } = require('../../shared/secretRedact.cjs');

const KEEP_MS = 24 * 3_600_000;

/**
 * @typedef {{ id: string, name: string, chatId: string | null, value: string, folder: string, usedAt: number, number: number }} Saved
 *   number: which of the values its name has held this is, for its label (shared/secretRedact.cjs)
 */

/**
 * @param {object} o
 * @param {() => string} o.root the vault's folder
 * @param {() => import('./secretFile.cjs').SafeStorage | null} o.safe
 * @param {{ add(name: string, value: string, number?: number): number, reserve(name: string, number: number): void }} [o.redactor]
 * @param {() => number} [o.now]
 */
function createSecretVault({ root, safe, redactor = appRedactor, now = Date.now }) {
  /** @type {Saved[] | null} */
  let list = null;
  const indexFile = () => path.join(root(), 'index.json');
  /**
   * How many values each name has held, deleted ones too: names and numbers alone. A stored text that shows a deleted
   * secret's label must never get another secret's value.
   */
  const numbersFile = () => path.join(root(), 'labels.json');
  /** @type {Map<string, number>} */
  let numbers = new Map();
  const dirOf = (/** @type {Saved} */ s) => path.join(root(), 'files', s.folder);
  const pathOf = (/** @type {Saved} */ s) => path.join(dirOf(s), s.name);
  const digest = (/** @type {string} */ text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 24);

  function readNumbers() {
    try {
      numbers = new Map(Object.entries(JSON.parse(fs.readFileSync(numbersFile(), 'utf8'))));
    } catch (error) {
      noteIgnored("read the numbers of the secrets' names", error, ['ENOENT']);
    }
    for (const [name, number] of numbers) redactor.reserve(name, number);
  }
  /** The number of a value about to be saved, kept before the value is anywhere. */
  function numberOf(/** @type {string} */ name, /** @type {string} */ value) {
    const number = redactor.add(name, value);
    if (number > (numbers.get(name) ?? 0)) {
      numbers.set(name, number);
      ownDir(root());
      writePrivate(numbersFile(), JSON.stringify(Object.fromEntries(numbers)));
    }
    return number;
  }

  /** The index, read once; every value goes to the redactor. Throws when it can't be decrypted, so nothing is saved over it. */
  function all() {
    if (!list) {
      readNumbers();
      const found = readSecret(indexFile(), safe());
      list = /** @type {Saved[]} */ (found ? JSON.parse(found.value) : []);
      for (const s of list) redactor.add(s.name, s.value, s.number);
    }
    return list;
  }
  /**
   * Before a new secret: an index another key wrote (a new Mac, a reset keychain) can never be read again, so it is put
   * aside rather than refuse every secret from now on. One that only waits for the keychain still refuses.
   */
  function writable() {
    try {
      all();
    } catch (error) {
      if (error instanceof SecretUnavailableError) throw error;
      noteIgnored('read the saved secrets', error);
      fs.renameSync(indexFile(), `${indexFile()}.unread-${now()}`);
      list = [];
    }
  }
  const keep = (/** @type {Saved[]} */ next) => {
    ownDir(root());
    writeSecret(indexFile(), JSON.stringify(next), safe(), 'the secret');
    list = next;
  };
  const dropFile = (/** @type {Saved} */ s) => fs.rmSync(pathOf(s), { force: true });
  const ownDir = (/** @type {string} */ dir) => fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const putFile = (/** @type {Saved} */ s) => {
    ownDir(dirOf(s));
    writePrivate(pathOf(s), s.value);
    arm(pathOf(s), fs.statSync(pathOf(s)).mtime);
  };
  const out = (/** @type {Saved} */ s) => ({ id: s.id, name: s.name, path: pathOf(s) });
  /** Names that differ only by case are one name: a Mac's disk keeps one file for both. */
  const fold = (/** @type {string} */ name) => name.toLowerCase();
  const named = (/** @type {string} */ chatId, /** @type {string} */ name) =>
    all().find((s) => s.chatId === chatId && fold(s.name) === fold(name));
  /** Writes the file and arms it: the access time is put behind the change time, so that the next read moves it. */
  const arm = (/** @type {string} */ file, /** @type {Date} */ changed) => fs.utimesSync(file, new Date(changed.getTime() - 1000), changed);

  /** Takes out the records `gone` matches, files first. */
  function removeWhere(/** @type {(s: Saved) => boolean} */ gone) {
    const next = all().filter((s) => !gone(s));
    if (next.length === all().length) return false;
    for (const s of all()) if (gone(s)) dropFile(s);
    keep(next);
    return true;
  }

  const filesDir = () => path.join(root(), 'files');
  /** A deleted or archived chat's own folder goes by its name alone, so also when the index can't be read. */
  const dropFolder = (/** @type {string} */ chatId) => fs.rmSync(path.join(filesDir(), digest(chatId)), { recursive: true, force: true });
  /**
   * Files aged by their own times, leaving `recorded` to their records: every file while the index can't be read, else
   * what no record owns (a write cut short).
   */
  function ageFiles(/** @type {number} */ before, /** @type {Set<string>} */ recorded) {
    try {
      for (const folder of fs.readdirSync(filesDir()))
        for (const name of fs.readdirSync(path.join(filesDir(), folder))) {
          const file = path.join(filesDir(), folder, name);
          const { atime, mtime } = fs.statSync(file);
          if (!recorded.has(file) && Math.max(atime.getTime(), mtime.getTime()) < before) fs.rmSync(file, { force: true });
        }
    } catch (error) {
      noteIgnored('age out secret files', error, ['ENOENT']);
    }
  }

  /** Saves `name` for a chat, or for a message not sent yet (chatId null), over what the name held, and writes its file. */
  function save(/** @type {string | null} */ chatId, /** @type {string} */ name, /** @type {string} */ value) {
    writable();
    const before = chatId ? named(chatId, name) : undefined;
    const id = before?.id ?? crypto.randomUUID();
    // the folder is named by a digest: a chat id is never a path. A message not sent yet has a folder of its own
    const folder = before?.folder ?? digest(chatId ?? id);
    const kept = before?.name ?? name;
    // known to the redactor before it is anywhere an agent could read it
    const number = numberOf(kept, value);
    /** @type {Saved} */
    const saved = { id, name: kept, chatId, value, folder, usedAt: now(), number };
    keep([...all().filter((s) => s.id !== id), saved]);
    putFile(saved);
    return out(saved);
  }

  return {
    load: () => void all(),
    save,
    /**
     * A message's secrets, none written over another: a name that holds another value, in this message or in the chat,
     * gets a number.
     */
    saveAll(/** @type {string | null} */ chatId, /** @type {{ name: string, value: string }[]} */ entries) {
      writable();
      const taken = new Map();
      return entries.map(({ name, value }) => {
        const held = (/** @type {string} */ n) => taken.get(fold(n)) ?? (chatId ? named(chatId, n)?.value : undefined);
        let free = name;
        for (let n = 2; (held(free) ?? value) !== value; n++) free = `${name.slice(0, 63 - String(n).length)}_${n}`;
        taken.set(fold(free), value);
        return save(chatId, free, value);
      });
    },
    /** The chat's saved secret of that name, or null. */
    find(/** @type {string} */ chatId, /** @type {string} */ name) {
      const s = named(chatId, name);
      return s ? out(s) : null;
    },
    /** Whether `form` is a form of one of the chat's saved values. */
    holds: (/** @type {string} */ chatId, /** @type {string} */ form) =>
      all().some((s) => s.chatId === chatId && formsOf(s.value).has(form)),
    /** A saved secret's value, for main alone: the person hands it to another chat, which saves its own. */
    valueOf: (/** @type {string} */ id) => all().find((s) => s.id === id)?.value ?? null,
    /** Hands a saved secret to the agent again: its file is written anew and its 24 hours start over. */
    use(/** @type {string} */ id) {
      const s = all().find((x) => x.id === id);
      if (!s) return null;
      const used = { ...s, usedAt: now() };
      keep(all().map((x) => (x === s ? used : x)));
      putFile(used);
      return out(used);
    },
    /** A message went to `chatId`: the secrets it names that had no chat yet are that chat's now. */
    claim(/** @type {string} */ chatId, /** @type {string} */ text) {
      const mine = (/** @type {Saved} */ s) => s.chatId === null && text.includes(pathOf(s));
      if (all().some(mine)) keep(all().map((s) => (mine(s) ? { ...s, chatId } : s)));
    },
    /** What Settings lists: never a value. */
    list: () => all().map((s) => ({ id: s.id, name: s.name, chatId: s.chatId, usedAt: s.usedAt })),
    remove: (/** @type {string} */ id) => removeWhere((s) => s.id === id),
    chatDeleted: (/** @type {string} */ chatId) => {
      dropFolder(chatId);
      return removeWhere((s) => s.chatId === chatId);
    },
    /** The files of an archived chat go at once; the record stays listed. */
    chatArchived(/** @type {string} */ chatId) {
      dropFolder(chatId);
      for (const s of all()) if (s.chatId === chatId) dropFile(s);
    },
    /** Removes files not used for 24 hours, and what was saved for a message that was never sent. */
    sweep() {
      const before = now() - KEEP_MS;
      try {
        all();
      } catch (error) {
        ageFiles(before, new Set());
        throw error;
      }
      ageFiles(before, new Set(all().map(pathOf)));
      removeWhere((s) => s.chatId === null && s.usedAt < before);
      /** @type {Map<string, number>} */
      const read = new Map();
      for (const s of all()) {
        try {
          // an armed file whose access time passed its change time was read since the last sweep
          const { atime, mtime } = fs.statSync(pathOf(s));
          const usedAt = atime > mtime ? Math.max(s.usedAt, atime.getTime()) : s.usedAt;
          if (usedAt !== s.usedAt) read.set(s.id, usedAt);
          if (usedAt < before) dropFile(s);
          else if (atime > mtime) arm(pathOf(s), mtime);
        } catch (error) {
          noteIgnored("age out a secret's file", error, ['ENOENT']);
        }
      }
      if (read.size) keep(all().map((s) => ({ ...s, usedAt: read.get(s.id) ?? s.usedAt })));
    },
  };
}

module.exports = { KEEP_MS, createSecretVault };
