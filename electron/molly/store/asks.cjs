// Requests from outside the computer: one row per message a bot was asked in (GitHub, Linear, Slack), with who sent it, what the gate decided (observed, accepted, held for the owner, refused), where a reply goes, and the conversation chat answering its thread. A message seen twice is one row.

const parseJson = (text) => {
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
};

const rowOf = (r) =>
  r == null
    ? null
    : {
        id: r.id,
        botId: r.bot_id,
        source: r.source,
        externalId: r.external_id,
        threadKey: r.thread_key,
        threadUrl: r.thread_url ?? null,
        actor: r.actor,
        actorName: r.actor_name ?? null,
        text: r.text,
        replyTo: parseJson(r.reply_to),
        status: r.status,
        chatId: r.chat_id ?? null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      };

/** How many requests one bot keeps. */
const ASKS_KEEP = 200;

/** @param {import('node:sqlite').DatabaseSync} db @param {{ now: () => number }} o */
function createAsks(db, { now }) {
  return {
    /** Records one request; returns null when this bot already saw that message. */
    add({ id, botId, source, externalId, threadKey, threadUrl = null, actor, actorName = null, text, replyTo = {}, status }) {
      const at = now();
      const info = db
        .prepare(
          'INSERT OR IGNORE INTO asks (id, bot_id, source, external_id, thread_key, thread_url, actor, actor_name, text, reply_to, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(id, botId, source, externalId, threadKey, threadUrl, actor, actorName, text, JSON.stringify(replyTo), status, at, at);
      if (Number(info.changes) === 0) return null;
      db.prepare(
        'DELETE FROM asks WHERE bot_id = ? AND id NOT IN (SELECT id FROM asks WHERE bot_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)',
      ).run(botId, botId, ASKS_KEEP);
      return this.get(id);
    },
    get(id) {
      return rowOf(db.prepare('SELECT * FROM asks WHERE id = ?').get(id));
    },
    list(botId, limit = 30) {
      return db.prepare('SELECT * FROM asks WHERE bot_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?').all(botId, limit).map(rowOf);
    },
    /** The chat already answering one thread for this bot, from its newest accepted request there. */
    threadChat(botId, source, threadKey) {
      return (
        db
          .prepare(
            "SELECT chat_id FROM asks WHERE bot_id = ? AND source = ? AND thread_key = ? AND status = 'accepted' AND chat_id IS NOT NULL ORDER BY created_at DESC, rowid DESC LIMIT 1",
          )
          .get(botId, source, threadKey)?.chat_id ?? null
      );
    },
    /** The newest accepted request a conversation chat answers: where its reply goes. */
    latestFor(chatId) {
      return rowOf(
        db.prepare("SELECT * FROM asks WHERE chat_id = ? AND status = 'accepted' ORDER BY created_at DESC, rowid DESC LIMIT 1").get(chatId),
      );
    },
    setStatus(id, status, chatId = undefined) {
      if (!['observed', 'accepted', 'held', 'refused'].includes(status)) throw new Error(`Unknown request status: ${String(status)}`);
      db.prepare('UPDATE asks SET status = ?, chat_id = coalesce(?, chat_id), updated_at = ? WHERE id = ?').run(
        status,
        chatId ?? null,
        now(),
        id,
      );
      return this.get(id);
    },
  };
}

module.exports = { createAsks, ASKS_KEEP };
