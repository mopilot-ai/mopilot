// Groups: rooms of two or more bots. A room has a name and whether every member answers the owner or only the ones mentioned; each member has its own chat for the room; what was said (by the owner or a bot) is kept in order, with how many bot-to-bot hand-offs led to it and whether delivery paused there.

const groupOf = (r) =>
  r == null ? null : { id: r.id, name: r.name, replies: r.replies, createdAt: r.created_at, updatedAt: r.updated_at };
// a message row always exists where it is read: listed, or just inserted
const messageOf = (r) => ({
  id: r.id,
  groupId: r.group_id,
  author: r.author,
  text: r.text,
  depth: r.depth,
  paused: r.paused === 1,
  at: r.at,
});

/** How many messages one room keeps. */
const MESSAGES_KEEP = 500;

/** @param {import('node:sqlite').DatabaseSync} db @param {{ now: () => number, atomic: (work: () => any) => any }} o */
function createGroups(db, { now, atomic }) {
  return {
    create({ id, name, replies = 'all', botIds }) {
      return atomic(() => {
        const at = now();
        db.prepare('INSERT INTO groups (id, name, replies, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, name, replies, at, at);
        for (const botId of botIds) db.prepare('INSERT INTO group_members (group_id, bot_id) VALUES (?, ?)').run(id, botId);
        return this.get(id);
      });
    },
    get(id) {
      return groupOf(db.prepare('SELECT * FROM groups WHERE id = ?').get(id));
    },
    list() {
      return db.prepare('SELECT * FROM groups ORDER BY created_at, name').all().map(groupOf);
    },
    update(id, { name, replies }) {
      const g = this.get(id);
      if (!g) return null;
      db.prepare('UPDATE groups SET name = ?, replies = ?, updated_at = ? WHERE id = ?').run(
        name ?? g.name,
        replies ?? g.replies,
        now(),
        id,
      );
      return this.get(id);
    },
    remove(id) {
      db.prepare('DELETE FROM groups WHERE id = ?').run(id);
    },
    /** The room's members, in the order they joined, with each one's chat for the room. */
    members(id) {
      return db
        .prepare('SELECT bot_id, chat_id FROM group_members WHERE group_id = ? ORDER BY rowid')
        .all(id)
        .map((r) => ({ botId: r.bot_id, chatId: r.chat_id ?? null }));
    },
    setMembers(id, botIds) {
      return atomic(() => {
        const keep = new Set(botIds);
        for (const m of this.members(id))
          if (!keep.has(m.botId)) db.prepare('DELETE FROM group_members WHERE group_id = ? AND bot_id = ?').run(id, m.botId);
        for (const botId of botIds) db.prepare('INSERT OR IGNORE INTO group_members (group_id, bot_id) VALUES (?, ?)').run(id, botId);
        db.prepare('UPDATE groups SET updated_at = ? WHERE id = ?').run(now(), id);
        return this.members(id);
      });
    },
    setChat(id, botId, chatId) {
      db.prepare('UPDATE group_members SET chat_id = ? WHERE group_id = ? AND bot_id = ?').run(chatId, id, botId);
    },
    /** The room a member's chat belongs to. */
    byChat(chatId) {
      const r = db.prepare('SELECT group_id, bot_id FROM group_members WHERE chat_id = ?').get(chatId);
      return r ? { groupId: r.group_id, botId: r.bot_id } : null;
    },
    say({ groupId, author, text, depth = 0, paused = false }) {
      const info = db
        .prepare('INSERT INTO group_messages (group_id, author, text, depth, paused, at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(groupId, author, text, depth, paused ? 1 : 0, now());
      db.prepare(
        'DELETE FROM group_messages WHERE group_id = ? AND id NOT IN (SELECT id FROM group_messages WHERE group_id = ? ORDER BY id DESC LIMIT ?)',
      ).run(groupId, groupId, MESSAGES_KEEP);
      return messageOf(db.prepare('SELECT * FROM group_messages WHERE id = ?').get(Number(info.lastInsertRowid)));
    },
    /** The latest messages of a room, oldest first. */
    messages(id, limit = 50) {
      return db
        .prepare('SELECT * FROM (SELECT * FROM group_messages WHERE group_id = ? ORDER BY id DESC LIMIT ?) ORDER BY id')
        .all(id, limit)
        .map(messageOf);
    },
  };
}

module.exports = { createGroups, MESSAGES_KEEP };
