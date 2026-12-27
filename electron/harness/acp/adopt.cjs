// Chats people started in opencode's or Antigravity's own terminal, put in MoPilot's sidebar: the agent's recent sessions
// (the Host's read-only SQLite lists, host/src/native/acpSqlite.mjs) that no MoPilot chat holds yet, and "adopt", which writes
// a chat transcript from what the agent kept (nativeHistory.cjs) with its session recorded, so the chat reads like any other
// and its next message reopens that session. Nothing of the agent is started, written or signed in.
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { fs } = require('../../platform/ports/fs.cjs');
const sqlite = require('../../../host/src/native/acpSqlite.mjs');
const { redactor } = require('../../../shared/secretRedact.cjs');
const { agyMessages, opencodeMessages, recordsOf, guarded } = require('./nativeHistory.cjs');

/** The harnesses whose terminal chats can be adopted, each with how its files are read. */
const ADOPTABLE = new Set(['opencode', 'antigravity']);
/** A session id as these agents spell one: it goes into a path. */
const SESSION_ID = /^[\w.-]{6,100}$/;
/** How many recent sessions a list shows. */
const LIST_LIMIT = 40;

/**
 * @param {object} o
 * @param o.items ItemsLog: where a chat's transcript records go
 * @param o.chats () => Promise<{ harness: string, sessionId: string | null }[]> the MoPilot chats now (acpHost.list)
 * @param [o.home] the user's home folder
 * @param [o.now] () => ms
 * @param [o.uuid] () => a new id
 * @param [o.natives] the Host adapters (tests)
 */
function createAdopter({ items, chats, home = os.homedir(), now = Date.now, uuid = crypto.randomUUID, natives }) {
  const adapters = () => natives ?? [sqlite.opencodeNativeSessions({ home }), sqlite.antigravityNativeSessions({ home })];
  const capOf = (/** @type {string} */ harness) => adapters().find((a) => a.family === `acp:${harness}`);
  const check = (/** @type {string} */ harness) => {
    if (!ADOPTABLE.has(harness)) throw new Error('This harness has no terminal chats to add');
  };

  /** The messages of one session, or none. */
  async function messagesOf(/** @type {string} */ harness, /** @type {string} */ id) {
    if (harness === 'antigravity') {
      const file = path.join(home, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs', 'transcript_full.jsonl');
      return guarded('an Antigravity transcript', () => agyMessages(fs.readFileSync(file, 'utf8')));
    }
    const file = path.join(home, '.local', 'share', 'opencode', 'opencode.db');
    return sqlite.readOnly(file, (db) => guarded('an opencode session', () => opencodeMessages(db, id)), []);
  }

  return {
    /**
     * The agent's recent sessions no MoPilot chat holds, newest first.
     * @param {string} harness @returns {Promise<{ id: string, title: string | null, cwd: string | null, updatedAt: number }[]>}
     */
    async list(harness) {
      check(harness);
      const cap = capOf(harness);
      if (!cap) return [];
      const held = new Set((await chats()).filter((c) => c.harness === harness && c.sessionId).map((c) => c.sessionId));
      const { sessions } = await cap.list({ limit: LIST_LIMIT });
      const shown = sessions.filter((s) => !held.has(s.id));
      const details = await cap.titles(shown.map((s) => s.id));
      return shown.map((s) => ({
        id: s.id,
        title: redactor.value(details.get(s.id)?.title ?? null),
        cwd: details.get(s.id)?.folder ?? null,
        updatedAt: s.updatedAt,
      }));
    },

    /**
     * A new MoPilot chat holding the session's messages: its key. Throws what the person should read.
     * @param {string} harness @param {string} id
     */
    async adopt(harness, id) {
      check(harness);
      if (!SESSION_ID.test(String(id))) throw new Error('Not a session');
      const cap = capOf(harness);
      if (!cap) throw new Error('That session is no longer there');
      const { sessions } = await cap.list({ limit: 500 });
      const row = sessions.find((s) => s.id === id);
      const detail = row ? (await cap.titles([id])).get(id) : null;
      if (!row) throw new Error('That session is no longer there');
      if (!detail?.folder || !path.isAbsolute(detail.folder)) throw new Error('That session has no folder');
      // the agent's own files hold what it printed
      const messages = redactor.value(await messagesOf(harness, id));
      if (!messages.length) throw new Error("Its messages can't be read");
      const key = `acp:${harness}:${uuid()}`;
      const at = now();
      items.append(key, { t: 'session', harness, sessionId: id, cwd: detail.folder, at: row.createdAt || at });
      items.append(key, { t: 'title', name: redactor.text(detail.title ?? messages[0].text).slice(0, 200), auto: true, at });
      for (const rec of recordsOf(messages, uuid)) items.append(key, rec);
      await items.flush?.(key);
      return key;
    },
  };
}

module.exports = { createAdopter, ADOPTABLE };
