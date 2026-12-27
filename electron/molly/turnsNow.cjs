// Which chats on this Mac are in a turn right now, kept in the bots store while Bots are on: after a quit or a crash it says which workers were really cut off, so one that had finished is never called cut off. No Electron imports.

const KEY = 'workers:running';

const listOf = (text) => {
  try {
    const list = JSON.parse(text || '[]');
    return Array.isArray(list) ? list.filter((id) => typeof id === 'string' && id) : [];
  } catch {
    return [];
  }
};

/**
 * @param {{ store: () => any, running: (chatId: string) => boolean, ending: () => boolean }} o `store`: the open bots store,
 *           or null while Bots are off; `ending`: the app is quitting, so a turn that stops now is one the quit cut off
 */
function createTurnsNow({ store, running, ending }) {
  /** @type {Set<string>} */
  const now = new Set();
  /** Chats that had a turn since the app opened: whatever stopped them last time, they went on. */
  const moved = new Set();
  /** What this run last wrote; null until the list the last run left has been read. */
  let written = /** @type {string | null} */ (null);

  function save(s) {
    const text = JSON.stringify([...now]);
    if (text === written) return;
    s.setting.set(KEY, text);
    written = text;
  }

  return {
    /** A chat's turn changed. */
    turn(chatId) {
      if (ending()) return;
      moved.add(chatId);
      now.add(chatId);
      // every chat is asked again, so one whose end was never heard is dropped at the next change
      for (const id of now) if (!running(id)) now.delete(id);
      const s = store();
      if (s && written !== null) save(s);
    },
    /** The chats that were in a turn when MoPilot last closed, once; this run's own list takes its place. */
    take(s) {
      if (written !== null) return [];
      const left = listOf(s.setting.get(KEY));
      save(s);
      return left.filter((id) => !moved.has(id));
    },
    /** Bots are being turned off: what runs goes on as ordinary chats, so nothing is left to call cut off. */
    leave(s) {
      if (written === null) return;
      s.setting.set(KEY, '[]');
      written = null;
    },
  };
}

module.exports = { createTurnsNow };
