// Which of a bot's items a request's chat (a bot answering someone outside) may see: one made in that chat, or linked to that chat or to the thread it answers (its URL or key). Every other item is the owner's. No Electron imports.

/** @param {any} s the open store */
function itemInThread(s, chatId, item) {
  if (item.chatId === chatId) return true;
  const ask = s.asks.latestFor(chatId);
  const refs = new Set([chatId, ask?.threadUrl, ask?.threadKey].filter((r) => typeof r === 'string' && r));
  return s.items.links(item.uid).some((l) => refs.has(l.ref));
}

module.exports = { itemInThread };
