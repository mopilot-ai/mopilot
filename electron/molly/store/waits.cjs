// Waits: a bot's "tell me when" promises. A time wait is due at an instant; a pull-request wait names a URL, keeps what was last seen of it and its deadline, and is checked by the service; a repeating wait carries its schedule and is moved to its next time after each firing. The row holds the prompt sent when it fires and how many attempts it has used.

const parseSpec = (text) => {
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
        chatId: r.chat_id,
        kind: r.kind,
        ref: r.ref ?? null,
        prompt: r.prompt,
        dueAt: r.due_at ?? null,
        attempts: r.attempts,
        maxAttempts: r.max_attempts,
        status: r.status,
        itemNumber: r.item_number ?? null,
        spec: parseSpec(r.spec),
        outcome: r.outcome ?? null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      };

/** @param {import('node:sqlite').DatabaseSync} db @param {{ now: () => number }} o */
function createWaits(db, { now }) {
  return {
    add({ id, botId, chatId, kind, ref = null, prompt, dueAt = null, maxAttempts = 0, itemNumber = null, spec = {} }) {
      const at = now();
      db.prepare(
        'INSERT INTO waits (id, bot_id, chat_id, kind, ref, prompt, due_at, attempts, max_attempts, status, item_number, spec, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)',
      ).run(id, botId, chatId, kind, ref, prompt, dueAt, maxAttempts, 'open', itemNumber, JSON.stringify(spec ?? {}), at, at);
      return this.get(id);
    },
    get(id) {
      return rowOf(db.prepare('SELECT * FROM waits WHERE id = ?').get(id));
    },
    list(botId, { openOnly = false } = {}) {
      return db
        .prepare(`SELECT * FROM waits WHERE bot_id = ?${openOnly ? " AND status = 'open'" : ''} ORDER BY created_at DESC`)
        .all(botId)
        .map(rowOf);
    },
    /** Open time and repeating waits whose instant has come, oldest first. */
    due(nowMs = now()) {
      return db
        .prepare(
          "SELECT * FROM waits WHERE status = 'open' AND kind IN ('time','repeat') AND due_at IS NOT NULL AND due_at <= ? ORDER BY due_at",
        )
        .all(nowMs)
        .map(rowOf);
    },
    /** Every open wait of one kind (the pull-request waits the service checks), oldest first. */
    open(kind) {
      return db.prepare("SELECT * FROM waits WHERE status = 'open' AND kind = ? ORDER BY created_at").all(kind).map(rowOf);
    },
    /** The open pull-request waits a bot already holds for one URL. */
    openFor(botId, kind, ref) {
      return db
        .prepare("SELECT * FROM waits WHERE status = 'open' AND bot_id = ? AND kind = ? AND ref = ? ORDER BY created_at")
        .all(botId, kind, ref)
        .map(rowOf);
    },
    /** Marks a wait as fired or canceled, with what made it so; no other status change is allowed. @param {string} id @param {string} status @param {string | null} [outcome] */
    settle(id, status, outcome = null) {
      if (!['fired', 'canceled'].includes(status)) throw new Error(`Unknown wait outcome: ${String(status)}`);
      db.prepare('UPDATE waits SET status = ?, outcome = coalesce(?, outcome), updated_at = ? WHERE id = ? AND status = ?').run(
        status,
        outcome,
        now(),
        id,
        'open',
      );
      return this.get(id);
    },
    /** Moves an open repeating wait to its next time and clears its attempts. */
    reschedule(id, dueAt) {
      db.prepare("UPDATE waits SET due_at = ?, attempts = 0, updated_at = ? WHERE id = ? AND status = 'open'").run(dueAt, now(), id);
      return this.get(id);
    },
    /** Keeps what a pull-request wait last saw, so the next look compares with it. */
    saveSpec(id, spec) {
      db.prepare("UPDATE waits SET spec = ?, updated_at = ? WHERE id = ? AND status = 'open'").run(JSON.stringify(spec ?? {}), now(), id);
      return this.get(id);
    },
    /** Points an open wait at another chat (its own was archived or deleted). */
    moveChat(id, chatId) {
      db.prepare("UPDATE waits SET chat_id = ?, updated_at = ? WHERE id = ? AND status = 'open'").run(chatId, now(), id);
      return this.get(id);
    },
    /** Starts a wait's attempts over (the owner chose Try again). */
    resetAttempts(id) {
      db.prepare("UPDATE waits SET attempts = 0, updated_at = ? WHERE id = ? AND status = 'open'").run(now(), id);
      return this.get(id);
    },
    /** Records one attempt; a wait past its maximum closes as fired. */
    attempted(id) {
      const at = now();
      db.prepare('UPDATE waits SET attempts = attempts + 1, updated_at = ? WHERE id = ?').run(at, id);
      const wait = this.get(id);
      if (wait && wait.maxAttempts > 0 && wait.attempts >= wait.maxAttempts) return this.settle(id, 'fired');
      return wait;
    },
    cancel(id) {
      return this.settle(id, 'canceled', 'canceled');
    },
  };
}

module.exports = { createWaits };
