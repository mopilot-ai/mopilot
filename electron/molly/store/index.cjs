// Molly's store: one node:sqlite file with the bots, their items, waits, suggestions, background runs, requests from outside, groups and memory history. No Electron imports; the clock and database are injected.

const { randomUUID } = require('node:crypto');
const { openDatabase, acknowledgeDamage, StoreDamagedError } = require('./open.cjs');
const { migrate, assertKnown, StoreNewerError } = require('./migrations.cjs');
const { createBots } = require('./bots.cjs');
const { createItems } = require('./items.cjs');
const { createWaits } = require('./waits.cjs');
const { createSuggestions } = require('./suggestions.cjs');
const { createMemory } = require('./memory.cjs');
const { createRuns } = require('./runs.cjs');
const { createAsks } = require('./asks.cjs');
const { createGroups } = require('./groups.cjs');

/**
 * Builds the store around an open, migrated database.
 * @param {{ db: import('node:sqlite').DatabaseSync, now: () => number, newId?: () => string }} o
 */
function createStore({ db, now, newId = randomUUID }) {
  let inTransaction = false;
  let open = true;

  /** Runs `work` in one transaction; a nested call joins the outer one. `work` must be synchronous. */
  function atomic(work) {
    if (inTransaction) return work();
    db.exec('BEGIN IMMEDIATE');
    inTransaction = true;
    try {
      const out = work();
      if (typeof (/** @type {any} */ (out)?.then) === 'function') throw new TypeError('atomic() work must be synchronous');
      db.exec('COMMIT');
      inTransaction = false;
      return out;
    } catch (e) {
      inTransaction = false;
      try {
        db.exec('ROLLBACK');
      } catch (rollbackError) {
        /** @type {any} */ (e).rollbackError = rollbackError;
      }
      throw e;
    }
  }

  return {
    db,
    atomic,
    bots: createBots(db, { now }),
    items: createItems(db, { now, newId, atomic }),
    waits: createWaits(db, { now }),
    suggestions: createSuggestions(db, { now }),
    memory: createMemory(db, { now }),
    runs: createRuns(db, { now }),
    asks: createAsks(db, { now }),
    groups: createGroups(db, { now, atomic }),
    /** One app-wide value (a source's read position, the owner's account on a source). */
    setting: {
      get: (key) => db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? null,
      set: (key, value) =>
        db
          .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
          .run(key, String(value)),
    },
    get isOpen() {
      return open;
    },
    close() {
      open = false;
      db.close();
    },
  };
}

/** Opens the file (see open.cjs for a damaged one) and builds the store. */
function openStore({ file, now, newId, openDb, fsOps }) {
  const db = openDatabase({ file, now, openDb, fsOps, migrate, assertKnown });
  db.exec('PRAGMA foreign_keys = ON');
  return createStore({ db, now, newId });
}

module.exports = { createStore, openStore, acknowledgeDamage, StoreDamagedError, StoreNewerError };
