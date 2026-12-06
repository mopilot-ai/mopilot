// The Claude sessions MoPilot made that no message has started yet, kept in a file beside the chats so a restart still starts each fresh in its own folder instead of resuming one that never existed.
const { readJsonRecord, writePrivate } = require('../../platform/fsutil.cjs');
const { noteIgnored } = require('../../ignored.cjs');

/** How long a session no message ever started is kept: a chat left that long unsent starts in its folder or not at all. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * What the adapter holds of a session a window or main registered (ClaudeAdapter.registerSession).
 * @param {{ cwd?: unknown, ephemeral?: unknown, forkFrom?: unknown, resume?: unknown }} info
 */
function sessionInfo(info) {
  return {
    cwd: typeof info.cwd === 'string' && info.cwd ? info.cwd : null,
    ephemeral: !!info.ephemeral,
    forkFrom: typeof info.forkFrom === 'string' && info.forkFrom ? info.forkFrom : null,
    fresh: info.resume !== true,
  };
}

/**
 * The sessions no message has started, kept in `file` (none kept without one). Only a session with a folder and a
 * future is kept: an ephemeral one (a phone side chat) ends with the run that made it.
 * @param {string | null | undefined | (() => string | null)} where the file, or how to find it when the adapter is made
 * @param {() => number} [now]
 */
function freshSessions(where, now = Date.now) {
  const file = typeof where === 'function' ? where() : where;
  /** @type {Record<string, { cwd: string, forkFrom: string | null, at: number }>} */
  const saved = {};
  const loaded = file ? readJsonRecord(file, {}) : {};
  for (const [key, e] of Object.entries(loaded)) {
    if (e && typeof e.cwd === 'string' && e.cwd && typeof e.at === 'number' && now() - e.at < KEEP_MS)
      saved[key] = { cwd: e.cwd, forkFrom: typeof e.forkFrom === 'string' ? e.forkFrom : null, at: e.at };
  }
  const write = () => {
    if (!file) return;
    try {
      writePrivate(file, JSON.stringify(saved));
    } catch (error) {
      // the session still starts fresh in this run; only a restart before its first message would forget it
      noteIgnored('keep the Claude Code sessions no message has started', error);
    }
  };
  return {
    /**
     * The kept sessions, as the adapter holds them: fresh, and `restored`, so their first turn checks that no transcript
     * appeared (a message the CLI took just before the app quit) before starting one.
     * @returns {Map<string, any>}
     */
    restore: () => new Map(Object.entries(saved).map(([key, e]) => [key, { ...sessionInfo(e), restored: true }])),
    /** Keeps a session no message has started; one without a folder or that ends with this run is not kept. */
    keep(key, /** @type {ReturnType<typeof sessionInfo>} */ sess) {
      if (!sess.fresh || sess.ephemeral || !sess.cwd) return;
      saved[key] = { cwd: sess.cwd, forkFrom: sess.forkFrom, at: now() };
      write();
    },
    /** Forgets a session once a message started it, or once it is known to have a transcript. */
    started(key) {
      if (!(key in saved)) return;
      delete saved[key];
      write();
    },
  };
}

/**
 * A session a window or main just created, named to the adapter (ClaudeAdapter.registerSession): its first message
 * starts it, not resumes it, unless it is registered to resume. A fresh one is kept for a restart; one to resume is not.
 * @param {any} adapter ClaudeAdapter
 * @param {unknown} key
 * @param {any} info
 */
function registerSession(adapter, key, info) {
  if (typeof key !== 'string' || !key) return false;
  const sess = sessionInfo(info);
  adapter.sessions.set(key, sess);
  if (sess.fresh) adapter.fresh.keep(key, sess);
  else adapter.fresh.started(key);
  return true;
}

module.exports = { freshSessions, sessionInfo, registerSession, KEEP_MS };
