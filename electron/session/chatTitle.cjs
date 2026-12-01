// A chat's name as the stable MoPilot chat owns it (#5929): a rename goes into every native session behind the chat, and a
// chat that moves to another harness (or back to one) gives the session it now runs on the name it already has, so each app
// that opens one of its sessions (Claude Code, Claude Desktop, Codex) shows the same name.
const { segmentKey } = require('../platform/segmentOwner.cjs');
const { parseKind } = require('../../shared/harnessKind.mjs');
const { noteIgnored, messageOf } = require('../ignored.cjs');

/**
 * @typedef {{ kind: string, nativeId: string, key: string }} Target a native session behind a chat
 * @typedef {{ rename(t: Target, name: string): Promise<unknown> | unknown, read?(t: Target): Promise<string | null> | string | null }} Family
 */

/**
 * @param {object} o
 * @param {(chatId: string) => { segments: { kind: string, nativeId: string }[] } | null | undefined} o.record the chat's record
 * @param {Record<string, Family>} o.families by harness family ('codex', 'claude', 'acp', 'terminal'): how a session is named, and its name read
 */
function createChatTitles({ record, families }) {
  /** The chat's native sessions, each once, first segment first. @param {string} chatId @returns {Target[]} */
  function targets(chatId) {
    const seen = new Set();
    /** @type {Target[]} */
    const out = [];
    for (const s of record(chatId)?.segments ?? []) {
      const key = segmentKey(s.kind, s.nativeId);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ kind: s.kind, nativeId: s.nativeId, key });
    }
    return out;
  }
  /** @param {Target} t */
  const familyOf = (t) => families[parseKind(t.kind)?.family ?? ''] ?? null;

  /** The name a session has, or null (none, a harness that keeps none, or one that can't be read). @param {Target} t */
  async function readName(t) {
    const read = familyOf(t)?.read;
    if (!read) return null;
    try {
      const name = await read(t);
      return typeof name === 'string' && name.trim() ? name.trim() : null;
    } catch (error) {
      noteIgnored("read a chat's name from one of its sessions", error);
      return null;
    }
  }

  return {
    targets,

    /**
     * The chat's name: its first session's, where the sidebar lists it, else the newest one a later session has.
     * @param {string} chatId @returns {Promise<string | null>}
     */
    async nameOf(chatId) {
      const all = targets(chatId);
      for (const t of [all[0], ...all.slice(1).reverse()].filter(Boolean)) {
        const name = await readName(t);
        if (name) return name;
      }
      return null;
    },

    /**
     * Name the chat in every session behind it. Each is named even when another fails (an earlier session deleted or
     * archived on its harness must not keep the others from the name): the failures are answered, by why; when no session
     * took the name, the first one is thrown.
     * @param {string} chatId @param {string} name
     * @returns {Promise<{ failed: string[] }>}
     */
    async rename(chatId, name) {
      const all = targets(chatId);
      if (!all.length) throw new Error(`Chat ${chatId} is not known.`);
      /** @type {unknown[]} */
      const failed = [];
      let named = 0;
      for (const t of all) {
        try {
          const family = familyOf(t);
          if (!family) throw new Error(`A ${t.kind} session can't be renamed here.`);
          await family.rename(t, name);
          named++;
        } catch (error) {
          failed.push(error);
        }
      }
      if (!named) throw failed[0];
      return { failed: failed.map(messageOf) };
    },

    /**
     * The chat moved to the session it runs on now: that session takes the name its other sessions have (the first one's,
     * else the newest), unless it already has it; back on its first session, a name given in the session it left wins.
     * Best effort: a session that can't be named keeps its own title, and the chat is still named everywhere else.
     * @param {string} chatId
     */
    async carry(chatId) {
      const all = targets(chatId);
      // one session: nothing moved
      if (all.length < 2) return;
      const cur = /** @type {{ kind: string, nativeId: string }} */ (record(chatId)?.segments.at(-1));
      const here = /** @type {Target} */ (all.find((t) => t.key === segmentKey(cur.kind, cur.nativeId)));
      const family = familyOf(here);
      if (!family) return;
      try {
        const others = all.filter((t) => t !== here);
        /** @type {string | null} */
        let name = null;
        for (const t of [others[0], ...others.slice(1).reverse()]) if ((name = await readName(t))) break;
        if (!name || (await readName(here)) === name) return;
        await family.rename(here, name);
      } catch (error) {
        noteIgnored("give a chat's name to the session it moved to", error);
      }
    },
  };
}

module.exports = { createChatTitles };
