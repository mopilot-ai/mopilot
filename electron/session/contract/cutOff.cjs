// What an adapter or a watcher asks before it takes an open turn for another app's: was it MoPilot's own, cut off when it last ended (session/cutOffTurns.cjs keeps the note).
const { turnKey } = require('../../../shared/turnKey.mjs');

/** Whether the chat's turn `id` is the one MoPilot was running when it last ended. @param {any} state SessionStore @param {string} chatId @param {string | null | undefined} id */
const cutOffHere = (state, chatId, id) => !!id && !!state?.has(chatId) && state.get(chatId).cutOffTurn === turnKey(id);

module.exports = { cutOffHere };
