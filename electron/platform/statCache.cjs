// What was read from another program's file, good while that file's stat is the same: in memory, and kept in a file of
// the app's data folder, so that the next run reads only what changed.
const path = require('node:path');
const { fs } = require('./ports/fs.cjs');
const { paths } = require('./ports/paths.cjs');
const { writeAtomic, writeAtomicAsync } = require('./fsutil.cjs');
const { WriteBehind } = require('./writeBehind.cjs');
const { endsWithProcess } = require('./endsWithProcess.cjs');
const { noteIgnored } = require('../ignored.cjs');

/** A change reaches the file this long after the last one, and this long after the first at the latest. */
const WRITE_IDLE_MS = 3000;
const WRITE_MAX_MS = 10_000;

/** The files are written behind, and what is still unwritten when the process ends is written then. */
const appWriter = new WriteBehind({
  writeAsync: writeAtomicAsync,
  writeSync: writeAtomic,
  remove: (file) => fs.rmSync(file, { force: true }),
  fs,
  note: noteIgnored,
  failed: (file, error) => noteIgnored(`save ${path.basename(file)}`, error),
  onFirstWrite: () => void endsWithProcess(() => appWriter.flushSync()),
  idleMs: WRITE_IDLE_MS,
  maxMs: WRITE_MAX_MS,
});

/** What of a file's stat changes with its content: a rewrite that puts the old modification time back moves the ctime. */
const statSig = (/** @type {{ size: number, mtimeMs: number, ctimeMs: number, ino: number }} */ s) =>
  `${s.size}:${s.mtimeMs}:${s.ctimeMs}:${s.ino}`;

/**
 * @template T
 * @param {object} o
 * @param {string} o.name the kept file's name in the data folder
 * @param {number} o.version of the values' shape: another one reads everything again
 * @param {() => string | null} o.key what the values were read under (a folder, a library's version); null: memory only
 * @param {(value: any) => boolean} [o.valid] whether a value read back has its shape
 * @param {(value: T) => boolean} [o.mayStore] whether a value may be on disk
 * @param {() => string} [o.dir] the data folder
 * @param {InstanceType<typeof WriteBehind>} [o.writer]
 */
function createStatCache({
  name,
  version,
  key,
  valid = () => true,
  mayStore = () => true,
  dir = () => paths.userData(),
  writer = appWriter,
}) {
  /** @type {Map<string, { sig: string, value: T }>} */
  let map = new Map();
  /** @type {string | null | undefined} the key the map was read under */
  let under;

  /** @type {string | null | undefined} where the file is; null: this process has no data folder */
  let at;
  function file() {
    if (at !== undefined) return at;
    try {
      at = path.join(dir(), name);
    } catch (error) {
      // a process with no data folder keeps its values in memory
      noteIgnored('find the data folder', error);
      at = null;
    }
    return at;
  }
  const read = (/** @type {string} */ f) => JSON.parse(String(fs.readFileSync(f, 'utf8')));
  const remove = (/** @type {string} */ f) => {
    try {
      fs.rmSync(f, { force: true });
    } catch (error) {
      noteIgnored(`remove ${name}`, error);
    }
  };

  /** The values under the key as it is now; a file of another key, another version or damaged goes. */
  function entries() {
    const now = key();
    if (now === under) return map;
    under = now;
    map = new Map();
    const f = now === null ? null : file();
    if (!f) return map;
    try {
      const kept = read(f);
      if (kept.v !== version || kept.key !== now) remove(f);
      else
        for (const [id, [sig, value]] of Object.entries(kept.entries))
          if (typeof sig === 'string' && valid(value)) map.set(id, { sig, value });
      // a value saved as one that may not be on disk, since the file was written: it goes now
      if ([...map.values()].some((e) => !mayStore(e.value))) {
        remove(f);
        changed();
      }
    } catch (error) {
      noteIgnored(`read ${name}`, error, ['ENOENT']);
      map = new Map();
      remove(f);
    }
    return map;
  }

  const produce = () =>
    JSON.stringify({
      v: version,
      key: under,
      entries: Object.fromEntries([...map].filter(([, e]) => mayStore(e.value)).map(([id, e]) => [id, [e.sig, e.value]])),
    });

  /** Something changed: the file is written again a little later. */
  function changed() {
    const f = under === null || under === undefined ? null : file();
    if (f) writer.set(f, produce, undefined, 0o600);
  }

  return {
    entries,
    changed,
    /** The value read from the file `id` names, while its stat is `sig`; undefined when it must be read. */
    get(/** @type {string} */ id, /** @type {string} */ sig) {
      const e = entries().get(id);
      return e?.sig === sig ? e.value : undefined;
    },
    set(/** @type {string} */ id, /** @type {string} */ sig, /** @type {T} */ value) {
      entries().set(id, { sig, value });
      changed();
    },
    delete(/** @type {string} */ id) {
      if (entries().delete(id)) changed();
    },
    /** Drops the values of files that are gone. */
    prune(/** @type {(id: string) => boolean} */ there) {
      for (const id of entries().keys()) if (!there(id)) this.delete(id);
    },
    /** What may be on disk changed: a file holding what it may not goes now, a write on its way with it. */
    recheck() {
      const f = file();
      if (!f) return;
      const unwritten = writer.pending(f);
      writer.cancel(f);
      let bad = false;
      try {
        bad = Object.values(read(f).entries).some((e) => !mayStore(/** @type {any} */ (e)[1]));
      } catch (error) {
        noteIgnored(`read ${name}`, error, ['ENOENT']);
        bad = /** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT';
      }
      if (bad) remove(f);
      if (bad || unwritten) changed();
    },
  };
}

module.exports = { appWriter, createStatCache, statSig, WRITE_IDLE_MS, WRITE_MAX_MS };
