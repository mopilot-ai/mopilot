// The memory history and the last copy of each bot's MEMORY.md, kept in the store so a bot's own file edits can be reconciled and every forget can be undone. The bot's tools can rewrite MEMORY.md; they cannot rewrite this history.

const HISTORY_KEEP = 200;

const rowOf = (r) =>
  r == null
    ? null
    : { id: r.id, action: r.action, fact: r.fact, lineIndex: r.line_index, data: r.data ?? null, at: r.at, undoneAt: r.undone_at ?? null };

/** @param {import('node:sqlite').DatabaseSync} db @param {{ now: () => number }} o */
function createMemory(db, { now }) {
  return {
    snapshot(botId) {
      return db.prepare('SELECT text FROM memory_snapshot WHERE bot_id = ?').get(botId)?.text ?? null;
    },
    /** Saves the copy just read or written; null before the bot's file was read once. */
    saveSnapshot(botId, text) {
      db.prepare(
        'INSERT INTO memory_snapshot (bot_id, text, updated_at) VALUES (?, ?, ?) ON CONFLICT(bot_id) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at',
      ).run(botId, String(text ?? ''), now());
    },
    add(botId, { action, fact, lineIndex = -1, data = null }) {
      const at = now();
      const info = db
        .prepare('INSERT INTO memory_history (bot_id, action, fact, line_index, data, at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(botId, action, fact, lineIndex, data, at);
      // keep a bounded history: the oldest entries go
      db.prepare(
        'DELETE FROM memory_history WHERE bot_id = ? AND id NOT IN (SELECT id FROM memory_history WHERE bot_id = ? ORDER BY id DESC LIMIT ?)',
      ).run(botId, botId, HISTORY_KEEP);
      return rowOf(db.prepare('SELECT * FROM memory_history WHERE id = ?').get(Number(info.lastInsertRowid)));
    },
    list(botId, limit = 50) {
      return db.prepare('SELECT * FROM memory_history WHERE bot_id = ? ORDER BY id DESC LIMIT ?').all(botId, limit).map(rowOf);
    },
    get(botId, id) {
      return rowOf(db.prepare('SELECT * FROM memory_history WHERE bot_id = ? AND id = ?').get(botId, id));
    },
    /** Marks one entry undone, once. Returns the entry, or null when it was already undone or is not there. */
    undo(botId, id) {
      db.prepare('UPDATE memory_history SET undone_at = ? WHERE bot_id = ? AND id = ? AND undone_at IS NULL').run(now(), botId, id);
      return this.get(botId, id);
    },
    /** The newest forget of these words that is not undone, if any. */
    lastForget(botId, fact) {
      return rowOf(
        db
          .prepare(
            "SELECT * FROM memory_history WHERE bot_id = ? AND action = 'forget' AND undone_at IS NULL AND lower(trim(fact)) = lower(trim(?)) ORDER BY id DESC LIMIT 1",
          )
          .get(botId, fact),
      );
    },
  };
}

module.exports = { createMemory, HISTORY_KEEP };
