// The bot context a turn asks for: one provider the app sets, a block only while it is valid, and a cache per chat and native session so a session that already has this block is not sent it again. A turn that did not start forgets it was sent.
const { isBotBlock } = require('../../../shared/molly/context.mjs');
const { noteIgnored } = require('../../ignored.cjs');

/** @typedef {(chatId: string, o: { query: string }) => string | null} BotContextProvider */

/** @type {BotContextProvider | null} */
let provider = null;
/** `${chatId}\0${session}` -> the block that native session was last given */
const sent = new Map();
const keyOf = (chatId, session) => `${chatId}\0${String(session ?? '')}`;

/** Sets the provider (null: none); returns a function that removes it again, unless another was set since. */
function setBotContextProvider(fn) {
  const mine = typeof fn === 'function' ? fn : null;
  provider = mine;
  sent.clear();
  return () => {
    if (provider !== mine) return;
    provider = null;
    sent.clear();
  };
}

/**
 * The block a bot chat's turn in native session `session` starts with: null when there is none, or when that session
 * was given this same block last.
 * @param {string} chatId
 * @param {{ session?: string | null, query?: string }} [o]
 */
function botContextFor(chatId, { session = null, query = '' } = {}) {
  if (!provider || typeof chatId !== 'string' || !chatId) return null;
  /** @type {string | null} */
  let block = null;
  try {
    const b = provider(chatId, { query: typeof query === 'string' ? query : '' });
    block = isBotBlock(b) ? b : null;
  } catch (error) {
    // the turn goes on without the bot's context rather than not at all
    noteIgnored("read a bot's context for a turn", error);
  }
  const key = keyOf(chatId, session);
  if (!block || sent.get(key) === block) return null;
  sent.set(key, block);
  return block;
}

/** The turn that was to carry the block did not start (or the session's context was cleared or compacted). */
function forgetBotSent(chatId, session = null) {
  if (session != null) sent.delete(keyOf(chatId, session));
  else for (const k of [...sent.keys()]) if (k.startsWith(`${chatId}\0`)) sent.delete(k);
}

module.exports = { setBotContextProvider, botContextFor, forgetBotSent };
