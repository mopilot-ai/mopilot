// The registry of named browser profiles and which one each chat's new tabs use (userData/capabilities/browser-profiles.json). Main owns it; windows mirror it.
const crypto = require('node:crypto');
const path = require('node:path');
const { fs } = require('../../platform/ports/fs.cjs');
const { writePrivate } = require('../../platform/fsutil.cjs');
const { mkdirPrivate } = require('../../platform/privateFiles.cjs');
const { readCheckedStore } = require('../../platform/checkedStore.cjs');
const { browserPartition, storageMode } = require('../../../shared/browserStorage.mjs');
const shared = require('../../../shared/browserProfiles.mjs');
const { attachedParent } = require('../../session/orchestration/family.cjs');

const { MAX_PROFILES, DEFAULT_PROFILE, DEFAULT_NAME, isProfileId, partitionOf, profileOf, cleanName } = shared;
const UNREADABLE = 'Couldn\u2019t read your browser profiles';
const empty = () => ({ version: 1, profiles: [], chats: {}, removed: [] });
const object = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function validate(v) {
  if (!object(v) || v.version !== 1 || !Array.isArray(v.profiles) || !object(v.chats) || !Array.isArray(v.removed))
    throw new Error('not a list of browser profiles');
  if (!v.profiles.every((p) => object(p) && isProfileId(p.id) && typeof p.name === 'string')) throw new Error('invalid profile');
  if (!Object.values(v.chats).every((id) => id === DEFAULT_PROFILE || isProfileId(id))) throw new Error('invalid choice');
  if (!v.removed.every(isProfileId)) throw new Error('invalid removed profile');
  return true;
}

class BrowserProfiles {
  /**
   * @param {{ dir: string, supported?: () => boolean, storage?: () => unknown,
   *           journal?: () => { child(id: string): any } | null | undefined, onChange?: () => void }} o
   *   dir: userData/capabilities
   *   supported: whether pane tabs are main's views; without them picks are ignored
   *   storage: the Settings → Browser → Storage preference
   *   journal: the chats other chats started (a child takes its parent's choice while attached)
   */
  constructor(o) {
    this.o = o;
    this.file = path.join(o.dir, 'browser-profiles.json');
    /** @type {any} */
    this.data = null;
  }

  supported() {
    return this.o.supported?.() !== false;
  }

  /**
   * The registry; throws while the file is there and can't be read, so nothing is created or written over it.
   * @returns {{ version: number, profiles: { id: string, name: string }[], chats: Record<string, string>, removed: string[] }}
   */
  read() {
    if (this.data) return this.data;
    const { data, error } = readCheckedStore(this.file, 'the saved browser profiles', validate);
    if (error) throw new Error(UNREADABLE);
    this.data = data ?? empty();
    return this.data;
  }

  #write(data) {
    mkdirPrivate(path.dirname(this.file));
    writePrivate(this.file, JSON.stringify(data, null, 2));
    this.data = data;
    this.o.onChange?.();
  }

  list() {
    return this.read().profiles.map((p) => ({ ...p }));
  }

  has(id) {
    return this.read().profiles.some((p) => p.id === id);
  }

  create(raw) {
    const data = this.read();
    if (data.profiles.length >= MAX_PROFILES) return { ok: false, message: `You can have up to ${MAX_PROFILES} profiles` };
    const named = cleanName(raw, data.profiles);
    if (named.name === undefined) return { ok: false, message: named.error };
    let id;
    do id = crypto.randomBytes(4).toString('hex');
    while (data.removed.includes(id) || data.profiles.some((p) => p.id === id));
    this.#write({ ...data, profiles: [...data.profiles, { id, name: named.name }] });
    return { ok: true, id };
  }

  rename(id, raw) {
    const data = this.read();
    if (!this.has(id)) return { ok: false, message: 'That profile was deleted' };
    const named = cleanName(
      raw,
      data.profiles.filter((p) => p.id !== id),
    );
    if (named.name === undefined) return { ok: false, message: named.error };
    this.#write({ ...data, profiles: data.profiles.map((p) => (p.id === id ? { id, name: named.name } : p)) });
    return { ok: true };
  }

  /** Takes a profile out of the registry for good: its chats go back to their usual one, and its id is never used again. */
  forget(id) {
    const data = this.read();
    const chats = Object.fromEntries(Object.entries(data.chats).filter(([, pick]) => pick !== id));
    this.#write({ ...data, profiles: data.profiles.filter((p) => p.id !== id), chats, removed: [...data.removed, id] });
  }

  /** Start over after the file could not be read: an empty registry replaces it (a copy was kept when it was read). */
  reset() {
    this.#write(empty());
  }

  /** The profile a chat's new tabs use ('default' or an id), or null for the chat's own storage choice. */
  pickChat(chatId, id) {
    if (typeof chatId !== 'string' || !chatId) return { ok: false, message: 'Open a chat first' };
    if (id !== null && id !== DEFAULT_PROFILE && !this.has(id)) return { ok: false, message: 'That profile was deleted' };
    const data = this.read();
    const chats = { ...data.chats };
    if (id === null) delete chats[chatId];
    else chats[chatId] = id;
    this.#write({ ...data, chats });
    return { ok: true };
  }

  /** A deleted chat's choice goes with it. */
  dropChat(chatId) {
    if (Object.hasOwn(this.read().chats, chatId)) this.pickChat(chatId, null);
  }

  /** The chat's own choice, else that of the chats that started it while it is attached to them. */
  pickOf(chatId) {
    const { chats } = this.read();
    const seen = new Set();
    for (let id = chatId; id && !seen.has(id); ) {
      seen.add(id);
      if (Object.hasOwn(chats, id)) return chats[id];
      const journal = this.o.journal?.();
      id = journal ? attachedParent(journal, id) : null;
    }
    return null;
  }

  /** The partition a new tab of this chat gets. */
  partitionFor(chatId) {
    const storage = this.o.storage?.();
    if (!this.supported() || !chatId) return browserPartition(storage, chatId);
    const pick = this.pickOf(chatId);
    return pick ? partitionOf(pick) : browserPartition(storage, chatId);
  }

  /** What "This chat uses" checks: the choice that counts, 'default' when every chat shares, else null (its own storage). */
  uses(chatId) {
    return this.pickOf(chatId) ?? (storageMode(this.o.storage?.()) === 'session' ? null : DEFAULT_PROFILE);
  }

  /** A profile's name by partition, or null when there are no profiles or the partition is a chat's own. */
  nameOf(partition) {
    const { profiles } = this.read();
    if (!profiles.length) return null;
    const id = profileOf(partition);
    if (id === DEFAULT_PROFILE) return DEFAULT_NAME;
    return profiles.find((p) => p.id === id)?.name ?? null;
  }

  /** What a page's line in the agent's tab list ends with: nothing while there are no profiles. */
  tag(partition) {
    const name = this.nameOf(partition);
    return name ? ` [profile: ${name}]` : '';
  }

  /** The line under the agent's tab list naming the profile its new tabs open in. */
  footer(chatId) {
    const name = this.supported() ? this.nameOf(this.partitionFor(chatId)) : null;
    return name ? `\nNew tabs open in the profile \u201c${name}\u201d. Only the user can change it.` : '';
  }

  /** The folder of a profile's own saved logins, site permissions and import ledger. */
  folder(id) {
    if (!isProfileId(id)) throw new Error('Not a browser profile');
    return path.join(this.o.dir, 'profiles', id);
  }

  /**
   * Run before any browser session is made: the storage Chromium kept for deleted profiles goes.
   * @param {string} sessionData Electron's sessionData folder
   */
  sweep(sessionData) {
    for (const id of this.read().removed) {
      fs.rmSync(path.join(sessionData, 'Partitions', `browser-p-${id}`), { recursive: true, force: true });
      fs.rmSync(this.folder(id), { recursive: true, force: true });
    }
  }
}

module.exports = { BrowserProfiles, UNREADABLE };
