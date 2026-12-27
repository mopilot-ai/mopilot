// Molly's store schema: the bots themselves, their items with links and an append-only event log, waits, suggestions, and the memory history the bot's tools cannot rewrite. Forward-only migrations, versioned by PRAGMA user_version; a database from a newer app is refused, not touched.

class StoreNewerError extends Error {
  constructor(found, known) {
    super(`The bots database is from a newer app (schema ${found}, this app knows ${known}). It was left untouched.`);
    this.name = 'StoreNewerError';
  }
}

/** One function per schema version; append, never edit a shipped one. */
const MIGRATIONS = [
  (db) =>
    db.exec(`
      CREATE TABLE bots (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        purpose TEXT NOT NULL DEFAULT '',
        harness TEXT NOT NULL,
        model TEXT,
        effort TEXT,
        permission TEXT NOT NULL DEFAULT 'default',
        paused INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE items (
        uid TEXT PRIMARY KEY,
        number INTEGER NOT NULL,
        bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
        chat_id TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'chat',
        title TEXT NOT NULL,
        description TEXT,
        done_means TEXT,
        status TEXT NOT NULL CHECK(status IN ('planned','working','waiting','needs_you','done','canceled')),
        question TEXT,
        close_note TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        last_event_id INTEGER NOT NULL DEFAULT 0,
        last_activity_at INTEGER NOT NULL,
        snoozed_until INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        closed_at INTEGER
      );
      CREATE UNIQUE INDEX items_bot_number ON items(bot_id, number);
      CREATE INDEX items_bot_status ON items(bot_id, status, last_activity_at DESC);

      CREATE TABLE item_links (
        item_uid TEXT NOT NULL REFERENCES items(uid) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK(kind IN ('session','pr','url','file','automation')),
        ref TEXT NOT NULL,
        added_at INTEGER NOT NULL,
        PRIMARY KEY (item_uid, kind, ref)
      );
      CREATE INDEX item_links_ref ON item_links(kind, ref);

      CREATE TABLE item_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        item_uid TEXT NOT NULL REFERENCES items(uid) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        actor TEXT NOT NULL,
        data TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX item_events_item ON item_events(item_uid, id);

      CREATE TABLE waits (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
        chat_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('time','pr')),
        ref TEXT,
        prompt TEXT NOT NULL,
        due_at INTEGER,
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','fired','canceled')),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX waits_due ON waits(status, kind, due_at);

      CREATE TABLE suggestions (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
        text TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        dismissed_at INTEGER,
        started_item INTEGER
      );
      CREATE INDEX suggestions_bot ON suggestions(bot_id, dismissed_at, created_at DESC);

      CREATE TABLE memory_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
        action TEXT NOT NULL CHECK(action IN ('forget','putback','restore')),
        fact TEXT NOT NULL,
        line_index INTEGER NOT NULL DEFAULT -1,
        at INTEGER NOT NULL,
        undone_at INTEGER
      );
      CREATE INDEX memory_history_bot ON memory_history(bot_id, at DESC);

      CREATE TABLE memory_snapshot (
        bot_id TEXT PRIMARY KEY REFERENCES bots(id) ON DELETE CASCADE,
        text TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `),
  // 2: pull-request, repeating and handed-chat waits (with the item they serve and their own state), per-bot settings, the
  // background runs (look around, tidy-up), and a tidy-up as one history entry that keeps the file it replaced
  (db) =>
    db.exec(`
      CREATE TABLE waits_v2 (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
        chat_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('time','pr','repeat','chat')),
        ref TEXT,
        prompt TEXT NOT NULL,
        due_at INTEGER,
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','fired','canceled')),
        item_number INTEGER,
        spec TEXT NOT NULL DEFAULT '{}',
        outcome TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      INSERT INTO waits_v2 (id, bot_id, chat_id, kind, ref, prompt, due_at, attempts, max_attempts, status, created_at, updated_at)
        SELECT id, bot_id, chat_id, kind, ref, prompt, due_at, attempts, max_attempts, status, created_at, updated_at FROM waits;
      DROP TABLE waits;
      ALTER TABLE waits_v2 RENAME TO waits;
      CREATE INDEX waits_due ON waits(status, kind, due_at);

      CREATE TABLE memory_history_v2 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
        action TEXT NOT NULL CHECK(action IN ('forget','putback','restore','tidy')),
        fact TEXT NOT NULL,
        line_index INTEGER NOT NULL DEFAULT -1,
        data TEXT,
        at INTEGER NOT NULL,
        undone_at INTEGER
      );
      INSERT INTO memory_history_v2 (id, bot_id, action, fact, line_index, at, undone_at)
        SELECT id, bot_id, action, fact, line_index, at, undone_at FROM memory_history;
      DROP TABLE memory_history;
      ALTER TABLE memory_history_v2 RENAME TO memory_history;
      CREATE INDEX memory_history_bot ON memory_history(bot_id, at DESC);

      ALTER TABLE bots ADD COLUMN settings TEXT NOT NULL DEFAULT '{}';

      CREATE TABLE runs (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK(kind IN ('look','tidy')),
        chat_id TEXT,
        status TEXT NOT NULL CHECK(status IN ('running','done','skipped','failed')),
        note TEXT,
        started_at INTEGER NOT NULL,
        ended_at INTEGER
      );
      CREATE INDEX runs_bot ON runs(bot_id, kind, started_at DESC);
    `),
  // 3: requests from outside the computer (GitHub, Linear, Slack): each one seen, who sent it, what the gate decided, and
  // the conversation chat that answers its thread
  (db) =>
    db.exec(`
      CREATE TABLE asks (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
        source TEXT NOT NULL CHECK(source IN ('github','linear','slack')),
        external_id TEXT NOT NULL,
        thread_key TEXT NOT NULL,
        thread_url TEXT,
        actor TEXT NOT NULL,
        actor_name TEXT,
        text TEXT NOT NULL,
        reply_to TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL CHECK(status IN ('observed','accepted','held','refused')),
        chat_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(bot_id, source, external_id)
      );
      CREATE INDEX asks_bot ON asks(bot_id, created_at DESC);
      CREATE INDEX asks_thread ON asks(bot_id, source, thread_key, created_at DESC);
      CREATE INDEX asks_chat ON asks(chat_id);
    `),
  // 4: groups: rooms of two or more bots, each member's chat for the room, and what was said there
  (db) =>
    db.exec(`
      CREATE TABLE groups (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        replies TEXT NOT NULL DEFAULT 'all' CHECK(replies IN ('all','mentioned')),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE group_members (
        group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
        chat_id TEXT,
        PRIMARY KEY (group_id, bot_id)
      );
      CREATE TABLE group_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        author TEXT NOT NULL,
        text TEXT NOT NULL,
        depth INTEGER NOT NULL DEFAULT 0,
        paused INTEGER NOT NULL DEFAULT 0,
        at INTEGER NOT NULL
      );
      CREATE INDEX group_messages_group ON group_messages(group_id, id);
    `),
  // 5: a fact the bot remembers with bot_memory_add is recorded in History as 'remember'
  (db) =>
    db.exec(`
      CREATE TABLE memory_history_v3 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
        action TEXT NOT NULL CHECK(action IN ('forget','putback','restore','tidy','remember')),
        fact TEXT NOT NULL,
        line_index INTEGER NOT NULL DEFAULT -1,
        data TEXT,
        at INTEGER NOT NULL,
        undone_at INTEGER
      );
      INSERT INTO memory_history_v3 (id, bot_id, action, fact, line_index, data, at, undone_at)
        SELECT id, bot_id, action, fact, line_index, data, at, undone_at FROM memory_history;
      DROP TABLE memory_history;
      ALTER TABLE memory_history_v3 RENAME TO memory_history;
      CREATE INDEX memory_history_bot ON memory_history(bot_id, at DESC);
    `),
];

const version = (db) => Number(/** @type {any} */ (db.prepare('PRAGMA user_version').get()).user_version);

/** Throws StoreNewerError for a database from a newer app, before anything about the file is changed. */
function assertKnown(db, migrations = MIGRATIONS) {
  const found = version(db);
  if (found > migrations.length) throw new StoreNewerError(found, migrations.length);
}

/** Brings the database to the newest schema, each step in its own transaction that re-reads the version first. */
function migrate(db, migrations = MIGRATIONS) {
  for (let step = 0; step < migrations.length; step++) {
    db.exec('BEGIN IMMEDIATE');
    try {
      assertKnown(db, migrations);
      if (version(db) <= step) {
        migrations[step](db);
        db.exec(`PRAGMA user_version = ${step + 1}`);
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}

module.exports = { MIGRATIONS, migrate, assertKnown, StoreNewerError };
