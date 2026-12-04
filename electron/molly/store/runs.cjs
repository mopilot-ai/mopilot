// Background runs of a bot (look around, tidy-up): when each started, its chat, and how it ended, so the scheduler runs each at most once per slot and the page can say when it last ran.

const rowOf = (r) =>
  r == null
    ? null
    : {
        id: r.id,
        botId: r.bot_id,
        kind: r.kind,
        chatId: r.chat_id ?? null,
        status: r.status,
        note: r.note ?? null,
        startedAt: r.started_at,
        endedAt: r.ended_at ?? null,
      };

/** How many runs of each kind a bot keeps. */
const RUNS_KEEP = 30;

/** @param {import('node:sqlite').DatabaseSync} db @param {{ now: () => number }} o */
function createRuns(db, { now }) {
  return {
    start({ id, botId, kind, chatId = null, status = 'running', note = null }) {
      const at = now();
      db.prepare('INSERT INTO runs (id, bot_id, kind, chat_id, status, note, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        id,
        botId,
        kind,
        chatId,
        status,
        note,
        at,
        status === 'running' ? null : at,
      );
      db.prepare(
        'DELETE FROM runs WHERE bot_id = ? AND kind = ? AND id NOT IN (SELECT id FROM runs WHERE bot_id = ? AND kind = ? ORDER BY started_at DESC, rowid DESC LIMIT ?)',
      ).run(botId, kind, botId, kind, RUNS_KEEP);
      return this.get(id);
    },
    get(id) {
      return rowOf(db.prepare('SELECT * FROM runs WHERE id = ?').get(id));
    },
    /** Ends a running run once; a run already ended keeps its first outcome. */
    end(id, status, note = null) {
      if (!['done', 'skipped', 'failed'].includes(status)) throw new Error(`Unknown run outcome: ${String(status)}`);
      db.prepare("UPDATE runs SET status = ?, note = coalesce(?, note), ended_at = ? WHERE id = ? AND status = 'running'").run(
        status,
        note,
        now(),
        id,
      );
      return this.get(id);
    },
    setChat(id, chatId) {
      db.prepare('UPDATE runs SET chat_id = ? WHERE id = ?').run(chatId, id);
      return this.get(id);
    },
    last(botId, kind) {
      return rowOf(
        db.prepare('SELECT * FROM runs WHERE bot_id = ? AND kind = ? ORDER BY started_at DESC, rowid DESC LIMIT 1').get(botId, kind),
      );
    },
    list(botId, limit = 10) {
      return db.prepare('SELECT * FROM runs WHERE bot_id = ? ORDER BY started_at DESC, rowid DESC LIMIT ?').all(botId, limit).map(rowOf);
    },
    /** The run a background chat belongs to. */
    byChat(chatId) {
      return rowOf(db.prepare('SELECT * FROM runs WHERE chat_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1').get(chatId));
    },
  };
}

module.exports = { createRuns, RUNS_KEEP };
