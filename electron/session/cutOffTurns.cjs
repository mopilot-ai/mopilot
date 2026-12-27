// The turn each chat runs, kept in a small file: after a quit or a crash nobody takes the turn it cut off for another app's.
const path = require('node:path');
const { turnKey } = require('../../shared/turnKey.mjs');
const { noteIgnored } = require('../ignored.cjs');
const { writePrivate, readStoreFile } = require('../platform/fsutil.cjs');
const { fs } = require('../platform/ports/fs.cjs');

/** The file's rows that name a turn. @param {any} data @returns {Record<string, string>} */
const rowsOf = (data) =>
  data && typeof data === 'object' && !Array.isArray(data)
    ? Object.fromEntries(Object.entries(data).filter(([, turn]) => typeof turn === 'string' && turn))
    : {};

/**
 * @param {string} file chat id -> the key of the turn it runs (shared/turnKey.mjs)
 * @param {{ elsewhere: (chatId: string) => boolean, ending: () => boolean }} opts whether another machine runs the chat (or it is a temporary
 * one), and whether the quit is decided: a turn that ends from then on is one the quit cut off
 */
function createCutOffTurns(file, { elsewhere, ending }) {
  let turns = rowsOf(readStoreFile(file, 'the turns that were running').data);
  /** chat id -> its last turn that a message started @type {Map<string, string>} */
  const asked = new Map();
  /** @param {Record<string, string>} next */
  const save = (next) => {
    turns = next;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      writePrivate(file, JSON.stringify(next), fs);
    } catch (error) {
      // only a restart in the middle of this turn would miss it
      noteIgnored('record which turns are running', error);
    }
  };
  /** @param {(chatId: string) => boolean} keep */
  const only = (keep) => Object.fromEntries(Object.entries(turns).filter(([chatId]) => keep(chatId)));
  return {
    /**
     * A session patch: a turn that starts (or is named by its harness) is written down, and one that ends is taken out. A crashed
     * harness ends nothing: its turn has no end on disk either.
     * @param {{ chatId: string, patch: { turn?: string, activeTurn?: { id?: string } | null } }} p
     */
    sessionPatch({ chatId, patch }) {
      const id = patch.activeTurn?.id;
      if (id) {
        // a turn the agent started by itself (a background task finished) has no message: on disk it follows the last one
        const unasked = id.startsWith('auto-');
        const turn = unasked ? (asked.get(chatId) ?? id) : turnKey(id);
        if (!unasked) asked.set(chatId, turn);
        if (turns[chatId] !== turn && !elsewhere(chatId)) save({ ...turns, [chatId]: turn });
      } else if (patch.turn === 'idle' && chatId in turns && !ending()) save(only((other) => other !== chatId));
    },
    /**
     * At startup: each chat learns the turn the last run was cut off in, until it runs another. A chat that is gone loses its row.
     * @param {{ patch: (chatId: string, partial: { cutOffTurn: string }) => unknown }} state
     * @param {(chatId: string) => boolean} known
     */
    restoreInto(state, known) {
      const kept = only(known);
      if (Object.keys(kept).length !== Object.keys(turns).length) save(kept);
      for (const [chatId, turn] of Object.entries(kept)) state.patch(chatId, { cutOffTurn: turn });
    },
  };
}

module.exports = { createCutOffTurns };
