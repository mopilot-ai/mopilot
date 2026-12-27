// Where a due wait is delivered: the chat that made it, or the bot's Home Chat (made when there is none) when that chat was archived or deleted. A wait is a promise to the person, not to one chat. No Electron imports.

/**
 * The chat a due wait goes to; a wait whose chat is gone is moved to the Home Chat. Throws when no Home Chat can be made,
 * which counts as one failed try.
 * @param {any} s the open store
 * @param {any} botChats
 * @param {any} bot
 * @param {any} wait
 * @returns {Promise<string>}
 */
async function chatForWait(s, botChats, bot, wait) {
  if (botChats.isUsable(wait.chatId)) return wait.chatId;
  const { chatId } = await botChats.ensureHome(bot);
  s.waits.moveChat(wait.id, chatId);
  return chatId;
}

module.exports = { chatForWait };
