// Opens Molly's database; a damaged one is set aside and the store stops, so damage is never read as "no bots" and items are neither lost nor duplicated. A stop marker survives restarts and is cleared only by a person's explicit acknowledge, after which a fresh database is created.
class StoreDamagedError extends Error {
  constructor(message, setAside) {
    super(message);
    this.name = 'StoreDamagedError';
    this.setAside = setAside;
  }
}

class IntegrityError extends Error {}
/** SQLITE_CORRUPT (11) and SQLITE_NOTADB (26), in any extended form, or a failed integrity check. */
const isDamage = (e) => e instanceof IntegrityError || (typeof e?.errcode === 'number' && [11, 26].includes(e.errcode & 0xff));

const SUFFIXES = ['', '-wal', '-shm'];
const markerOf = (file) => `${file}.stopped`;
/** The kept database a marker's words name: the set-aside one, the file itself when it was left in place, or null. */
const keptIn = (words, file) => (words.endsWith('left in place') ? file : (/it was kept as (.+)$/.exec(words)?.[1] ?? null));

const defaultOpen = (file) => new (require('node:sqlite').DatabaseSync)(file);

/**
 * Opens (creating on first run), checks and migrates the database.
 * @param {{ file: string, now: () => number, openDb?: (file: string) => any, fsOps: any, migrate: (db: any) => void, assertKnown: (db: any) => void }} o
 */
function openDatabase({ file, now, openDb = defaultOpen, fsOps, migrate, assertKnown }) {
  if (fsOps.existsSync(markerOf(file))) {
    const words = fsOps.readFileSync(markerOf(file), 'utf8');
    throw new StoreDamagedError(`Bots are stopped: ${words}`, keptIn(words, file));
  }
  let db;
  try {
    db = openDb(file);
    db.exec('PRAGMA busy_timeout = 5000');
    const check = db.prepare('PRAGMA quick_check').get().quick_check;
    if (check !== 'ok') throw new IntegrityError(`integrity check failed: ${check}`);
    assertKnown(db);
    db.exec('PRAGMA journal_mode = WAL');
    migrate(db);
    return db;
  } catch (e) {
    let closeNote = '';
    try {
      db?.close();
    } catch (closeError) {
      closeNote = `; closing it also failed (${closeError.message})`;
    }
    // Only corruption is damage. A locked file, a missing folder, a full disk or a newer schema leaves a healthy database in place.
    if (!isDamage(e)) throw e;
    const setAside = `${file}.damaged-${now()}`;
    const message = `the database could not be read (${e.message}${closeNote}); it was kept as ${setAside}`;
    // the marker first: a crash between it and the renames still leaves Bots stopped, never a fresh empty database
    fsOps.writeFileSync(markerOf(file), message, { mode: 0o600 });
    const moved = [];
    try {
      for (const sfx of SUFFIXES) {
        if (fsOps.existsSync(file + sfx)) {
          fsOps.renameSync(file + sfx, setAside + sfx);
          moved.push(sfx);
        }
      }
    } catch (renameError) {
      for (const sfx of moved) fsOps.renameSync(setAside + sfx, file + sfx);
      fsOps.writeFileSync(
        markerOf(file),
        `the database could not be read (${e.message}) and could not be set aside (${renameError.message}); it was left in place`,
        { mode: 0o600 },
      );
      throw new StoreDamagedError(`Bots stopped: could not set the damaged database aside (${renameError.message})`, file);
    }
    throw new StoreDamagedError(`Bots stopped: ${message}`, setAside);
  }
}

/** A person's explicit action: lets the next open create a fresh database. The set-aside file stays on disk. */
function acknowledgeDamage(file, fsOps) {
  if (!fsOps.existsSync(markerOf(file))) return false;
  fsOps.renameSync(markerOf(file), `${markerOf(file)}.acknowledged`);
  return true;
}

module.exports = { openDatabase, acknowledgeDamage, StoreDamagedError, IntegrityError };
