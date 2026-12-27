// The ledger's usage by chat (Settings → Estimated cost), added up from the raw day files only when asked: a past day is read again only when its file changed.
const path = require('node:path');
const { fs } = require('../platform/ports/fs.cjs');
const { writePrivate } = require('../platform/fsutil.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { usageRows, mergeRows } = require('../../shared/costSummary.mjs');

/** @typedef {import('../../shared/costSummary.mjs').UsageRow & { chat: string }} ChatRow */

/** A day file's rows by chat; a line with no chat is no chat's. @param {any[]} lines @returns {Map<string, any[]>} */
function byChat(lines) {
  /** @type {Map<string, any[]>} */
  const chats = new Map();
  for (const line of lines) {
    if (typeof line.chat !== 'string') continue;
    const mine = chats.get(line.chat);
    if (mine) mine.push(line);
    else chats.set(line.chat, [line]);
  }
  return new Map([...chats].map(([chat, mine]) => [chat, usageRows(mine, '')]));
}

const ownFile = (/** @type {string} */ dir) => path.join(dir, 'own-chats.json');

/** The ids of chats whose usage is never shown by chat, kept for once their records are gone (Reset MoMo). @param {string} dir @returns {string[]} */
function ownChats(dir) {
  try {
    const ids = JSON.parse(fs.readFileSync(ownFile(dir), 'utf8'));
    return Array.isArray(ids) ? ids : [];
  } catch (error) {
    noteIgnored('read the chats left out of usage by chat', error, ['ENOENT']);
    return [];
  }
}

/** Adds `id` to them; a ledger that has written nothing has nothing to leave out. @param {string | undefined} dir @param {string} id */
function keepOwnChat(dir, id) {
  if (!dir || !fs.existsSync(dir)) return;
  try {
    writePrivate(ownFile(dir), JSON.stringify([...new Set([...ownChats(dir), id])]), fs);
  } catch (error) {
    noteIgnored('keep a chat out of usage by chat', error);
  }
}

class ChatUsage {
  /** @param {{ fsp: any, file: (day: string) => string, parse: (text: string) => any[] }} o */
  constructor(o) {
    this.o = o;
    /** @type {Map<string, { stamp: string, chats: Map<string, any[]> }>} */
    this.days = new Map();
  }

  /** One day's rows by chat; a file gone meanwhile holds none, any other failure throws. @param {string} day */
  async day(day) {
    const file = this.o.file(day);
    try {
      const s = await this.o.fsp.stat(file);
      const stamp = `${s.size}:${s.mtimeMs}`;
      const kept = this.days.get(day);
      if (kept?.stamp === stamp) return kept.chats;
      const chats = byChat(this.o.parse(String(await this.o.fsp.readFile(file, 'utf8'))));
      this.days.set(day, { stamp, chats });
      return chats;
    } catch (error) {
      if (error?.code === 'ENOENT') return new Map();
      throw error;
    }
  }

  /** Usage by chat, harness, model and way of paying over `days`, the days no longer listed forgotten. @param {string[]} days @param {string[]} listed @returns {Promise<ChatRow[]>} */
  async rows(days, listed) {
    for (const day of this.days.keys()) if (!listed.includes(day)) this.days.delete(day);
    /** @type {Map<string, any[]>} */
    const all = new Map();
    for (const day of days) for (const [chat, rows] of await this.day(day)) all.set(chat, [...(all.get(chat) ?? []), ...rows]);
    return [...all].flatMap(([chat, rows]) => mergeRows(rows).map((r) => ({ chat, ...r })));
  }
}

module.exports = { ChatUsage, ownChats, keepOwnChat };
