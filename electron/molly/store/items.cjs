// The items table: numbered per bot, with a "done means" line, an optional question, links to workers and pull requests, and an append-only event log. Every write bumps the item's version, so a tool that read an older one is told to read again.

const ITEM_COLUMNS =
  'uid, number, bot_id, chat_id, source, title, description, done_means, status, question, close_note, version, last_event_id, last_activity_at, snoozed_until, created_at, updated_at, closed_at';

const parseJson = (text) => {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
};

const itemOf = (r) =>
  r == null
    ? null
    : {
        uid: r.uid,
        number: r.number,
        botId: r.bot_id,
        chatId: r.chat_id,
        source: r.source,
        title: r.title,
        description: r.description ?? null,
        doneMeans: r.done_means ?? null,
        status: r.status,
        ask: parseJson(r.question),
        closeNote: r.close_note ?? null,
        version: r.version,
        lastEventId: r.last_event_id,
        lastActivityAt: r.last_activity_at,
        snoozedUntil: r.snoozed_until ?? null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        closedAt: r.closed_at ?? null,
      };

const eventOf = (r) => ({ id: r.id, kind: r.kind, actor: r.actor, data: parseJson(r.data) ?? {}, at: r.created_at });
const linkOf = (r) => ({ kind: r.kind, ref: r.ref, at: r.added_at });

/** @param {import('node:sqlite').DatabaseSync} db @param {{ now: () => number, newId: () => string, atomic: (fn: () => any) => any }} o */
function createItems(db, { now, newId, atomic }) {
  /** Appends one event and bumps the item's version and activity. */
  function record(item, { kind, actor = 'bot', data = {} }) {
    const at = now();
    const info = db
      .prepare('INSERT INTO item_events (item_uid, kind, actor, data, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(item.uid, kind, actor, JSON.stringify(data), at);
    db.prepare('UPDATE items SET version = version + 1, last_event_id = ?, last_activity_at = ?, updated_at = ? WHERE uid = ?').run(
      Number(info.lastInsertRowid),
      at,
      at,
      item.uid,
    );
    return Number(info.lastInsertRowid);
  }

  function uidOf(botId, number) {
    return db.prepare('SELECT uid FROM items WHERE bot_id = ? AND number = ?').get(botId, number)?.uid ?? null;
  }

  return {
    list(botId, { includeClosed = false, status = null } = {}) {
      const rows = db
        .prepare(
          `SELECT ${ITEM_COLUMNS} FROM items WHERE bot_id = ?${status ? ' AND status = ?' : includeClosed ? '' : " AND status NOT IN ('done','canceled')"} ORDER BY last_activity_at DESC, number DESC`,
        )
        .all(...(status ? [botId, status] : [botId]));
      return rows.map(itemOf);
    },
    get(botId, number) {
      return itemOf(db.prepare(`SELECT ${ITEM_COLUMNS} FROM items WHERE bot_id = ? AND number = ?`).get(botId, number));
    },
    /** A new item, numbered after the bot's last one. */
    add({ botId, chatId, source = 'chat', title, description = null, doneMeans = null, status = 'working', ask = null }) {
      return atomic(() => {
        const last = db.prepare('SELECT MAX(number) AS n FROM items WHERE bot_id = ?').get(botId)?.n ?? 0;
        const number = Number(last) + 1;
        const at = now();
        const uid = newId();
        db.prepare(
          `INSERT INTO items (uid, number, bot_id, chat_id, source, title, description, done_means, status, question, version, last_event_id, last_activity_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?)`,
        ).run(uid, number, botId, chatId, source, title, description, doneMeans, status, ask ? JSON.stringify(ask) : null, at, at, at);
        const item = this.get(botId, number);
        record(item, { kind: 'create', data: { title, status } });
        return this.get(botId, number);
      });
    },
    /**
     * One change to an item: status, comment, question, wait note or snooze. `expectedVersion` refuses a stale write.
     * Returns the item as saved, or throws `stale` when the version moved.
     */
    update(botId, number, patch, { actor = 'bot', expectedVersion = null } = {}) {
      return atomic(() => {
        const item = this.get(botId, number);
        if (!item) throw Object.assign(new Error(`No item #${number}`), { code: 'not_found' });
        if (expectedVersion !== null && expectedVersion !== item.version)
          throw Object.assign(new Error(`Item #${number} changed since you read it; read it again.`), { code: 'stale' });
        const status = patch.status ?? item.status;
        const ask = 'ask' in patch ? patch.ask : item.ask;
        const snoozed = 'snoozedUntil' in patch ? patch.snoozedUntil : item.snoozedUntil;
        const closed = status === 'done' || status === 'canceled';
        const at = now();
        db.prepare('UPDATE items SET status = ?, question = ?, snoozed_until = ?, close_note = ?, closed_at = ? WHERE uid = ?').run(
          status,
          ask ? JSON.stringify(ask) : null,
          snoozed ?? null,
          closed ? (patch.closeNote ?? item.closeNote) : null,
          closed ? (item.closedAt ?? at) : null,
          item.uid,
        );
        if (patch.comment) record(item, { kind: 'comment', actor, data: { text: patch.comment } });
        if (status !== item.status)
          record(item, { kind: 'status', actor, data: { from: item.status, to: status, note: patch.note ?? null } });
        if ('ask' in patch) record(item, { kind: 'ask', actor, data: { ask } });
        if ('snoozedUntil' in patch) record(item, { kind: 'snooze', actor, data: { until: snoozed ?? null } });
        if (!patch.comment && status === item.status && !('ask' in patch) && !('snoozedUntil' in patch))
          record(item, { kind: 'update', actor, data: {} });
        return this.get(botId, number);
      });
    },
    comment(botId, number, text, { actor = 'bot' } = {}) {
      return atomic(() => {
        const item = this.get(botId, number);
        if (!item) throw Object.assign(new Error(`No item #${number}`), { code: 'not_found' });
        record(item, { kind: 'comment', actor, data: { text } });
        return this.get(botId, number);
      });
    },
    link(botId, number, kind, ref) {
      return atomic(() => {
        const item = this.get(botId, number);
        if (!item) throw Object.assign(new Error(`No item #${number}`), { code: 'not_found' });
        db.prepare('INSERT OR IGNORE INTO item_links (item_uid, kind, ref, added_at) VALUES (?, ?, ?, ?)').run(item.uid, kind, ref, now());
        record(item, { kind: 'link', data: { kind, ref } });
        return this.get(botId, number);
      });
    },
    close(botId, number, { status = 'done', note = null, actor = 'bot' } = {}) {
      return this.update(botId, number, { status, closeNote: note }, { actor });
    },
    events(uid, limit = 40) {
      return db
        .prepare('SELECT id, kind, actor, data, created_at FROM item_events WHERE item_uid = ? ORDER BY id DESC LIMIT ?')
        .all(uid, limit)
        .map(eventOf)
        .reverse();
    },
    links(uid) {
      return db.prepare('SELECT kind, ref, added_at FROM item_links WHERE item_uid = ? ORDER BY added_at, kind').all(uid).map(linkOf);
    },
    /** Open-item counts by status for a bot. */
    counts(botId) {
      const out = { needs_you: 0, working: 0, waiting: 0, planned: 0, done: 0, canceled: 0 };
      for (const row of db.prepare('SELECT status, COUNT(*) AS n FROM items WHERE bot_id = ? GROUP BY status').all(botId))
        out[row.status] = Number(row.n);
      return out;
    },
    itemUid: uidOf,
  };
}

module.exports = { createItems };
