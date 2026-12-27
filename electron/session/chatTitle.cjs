// A chat's name as the stable MoPilot chat owns it (#5929): a rename goes into every native session behind the chat, and a
// chat that moves to another harness (or back to one) gives the session it now runs on the name it already has, so each app
// that opens one of its sessions (Claude Code, Claude Desktop, Codex) shows the same name.
const { segmentKey } = require('../platform/segmentOwner.cjs');
const { parseKind } = require('../../shared/harnessKind.mjs');
const { noteIgnored, messageOf } = require('../ignored.cjs');
const { clock } = require('../platform/ports/clock.cjs');
const { generatedTitle } = require('../../shared/title.mjs');

/** The longest a harness's title writer may take (as harness/autoTitle.cjs holds a new chat's). */
const TITLE_MS = 30_000;

/**
 * `p`'s value, or null once `ms` pass first (the work itself is left to finish or fail on its own).
 * @template T
 * @param {Promise<T>} p @param {number} ms
 * @returns {Promise<T | null>}
 */
function within(p, ms) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const late = new Promise((resolve) => {
    timer = clock.setTimeout(resolve, ms, null);
    timer.unref?.();
  });
  return /** @type {Promise<T | null>} */ (Promise.race([p, late]).finally(() => clock.clearTimeout(timer)));
}

/**
 * @typedef {{ kind: string, nativeId: string, key: string }} Target a native session behind a chat
 * @typedef {{ rename(t: Target, name: string): Promise<unknown> | unknown, generate?(t: Target, prompt: string, chatId: string): Promise<unknown> | unknown, read?(t: Target): Promise<string | null> | string | null }} Family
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

  /**
   * Name the chat in every session behind it. Each is named even when another fails (an earlier session deleted or
   * archived on its harness must not keep the others from the name): the failures are answered, by why; when no session
   * took the name, the first one is thrown.
   * @param {string} chatId @param {string} name
   * @returns {Promise<{ failed: string[] }>}
   */
  async function rename(chatId, name) {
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
  }

  return {
    targets,
    rename,

    /**
     * A new title for the chat from its first message, written by the harness it runs on now. Only written: the window
     * names the chat with it (the explicit Regenerate title action, which may replace a name the user typed). A harness
     * without a title writer, or a writer that answers nothing, throws.
     * @param {string} chatId @param {string} prompt the chat's first message
     * @returns {Promise<{ name: string }>}
     */
    async write(chatId, prompt) {
      const here = targets(chatId).at(-1);
      if (!here) throw new Error(`Chat ${chatId} is not known.`);
      const generate = familyOf(here)?.generate;
      if (!generate) throw new Error("This chat's agent can't write titles.");
      const raw = await within(
        Promise.resolve().then(() => generate(here, prompt, chatId)),
        TITLE_MS,
      );
      if (typeof raw !== 'string' || !raw.trim()) throw new Error('No title came back.');
      return { name: generatedTitle(raw, prompt) };
    },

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
