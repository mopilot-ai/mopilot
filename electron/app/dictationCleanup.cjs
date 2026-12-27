// "Clean up dictation": the chat's own agent tidies a dictation's text on its small model, without tools; null (the raw
// words stay) when it is off, the chat can't write apart from itself (MoMo), or nothing usable comes back in time.
const { CLEANUP_MS, CLEANUP_MAX_CHARS, CLEANUP_INSTRUCTIONS, cleanupPrompt, cleanedText } = require('../../shared/dictationAfter.mjs');
const { writeText } = require('./writeText.cjs');

/**
 * @param {{ live: any, readState: () => any }} deps
 * @param {unknown} chatId
 * @param {unknown} text the words as the message box has them
 * @returns {Promise<string | null>}
 */
async function cleanUpDictation({ live, readState }, chatId, text) {
  const prefs = readState()?.prefs;
  if (!prefs?.dictationCleanup || typeof chatId !== 'string' || !chatId) return null;
  if (typeof text !== 'string' || !text.trim() || text.length > CLEANUP_MAX_CHARS) return null;
  const reply = await writeText(live.controller, chatId, cleanupPrompt(text), {
    cwd: '',
    claudeBin: prefs.claudeBin ?? null,
    ms: CLEANUP_MS,
    instructions: CLEANUP_INSTRUCTIONS,
    small: true,
    // the one writer that may start an agent's shared process: the person asked for tidied words
    start: true,
  });
  return cleanedText(reply, text);
}

module.exports = { cleanUpDictation };
