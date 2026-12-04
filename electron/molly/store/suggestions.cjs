// Suggestions: what a bot noticed while looking around, one line each. Starting one makes an item; dismissing one keeps it from ever coming back, by the same words (case-insensitive).

const rowOf = (r) =>
  r == null
    ? null
    : {
        id: r.id,
        botId: r.bot_id,
        text: r.text,
        createdAt: r.created_at,
        dismissedAt: r.dismissed_at ?? null,
        startedItem: r.started_item ?? null,
      };

/** @param {import('node:sqlite').DatabaseSync} db @param {{ now: () => number }} o */
function createSuggestions(db, { now }) {
  return {
    list(botId, { includeDismissed = false } = {}) {
      return db
        .prepare(
          `SELECT * FROM suggestions WHERE bot_id = ?${includeDismissed ? '' : ' AND dismissed_at IS NULL'} ORDER BY created_at DESC`,
        )
        .all(botId)
        .map(rowOf);
    },
    /** Adds one, unless the bot already suggested or had dismissed the same words. Returns null for a repeat. */
    add({ id, botId, text }) {
      const same = db
        .prepare('SELECT * FROM suggestions WHERE bot_id = ? AND lower(trim(text)) = lower(trim(?)) ORDER BY created_at DESC LIMIT 1')
        .get(botId, text);
      if (same) return null;
      db.prepare('INSERT INTO suggestions (id, bot_id, text, created_at) VALUES (?, ?, ?, ?)').run(id, botId, text, now());
      return rowOf(db.prepare('SELECT * FROM suggestions WHERE id = ?').get(id));
    },
    dismiss(botId, id) {
      db.prepare('UPDATE suggestions SET dismissed_at = ? WHERE id = ? AND bot_id = ? AND dismissed_at IS NULL').run(now(), id, botId);
      return rowOf(db.prepare('SELECT * FROM suggestions WHERE id = ? AND bot_id = ?').get(id, botId));
    },
    start(botId, id, itemNumber) {
      db.prepare('UPDATE suggestions SET started_item = ? WHERE id = ? AND bot_id = ?').run(itemNumber, id, botId);
      return rowOf(db.prepare('SELECT * FROM suggestions WHERE id = ? AND bot_id = ?').get(id, botId));
    },
  };
}

module.exports = { createSuggestions };
