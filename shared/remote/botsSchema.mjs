// Params of the bots' phone methods (bots.*, phone only, offered while bots are on): the page's view, answering an item's question or commenting on it, allowing or ignoring a held request, opening a bot's chat, and speaking in a group. Written as a factory over schema.mjs's helpers so the two modules never import each other.

/** The longest text a phone sends to a bot. */
export const BOTS_TEXT_MAX = 6000;

/** @param {{ bad: (message: string) => Error }} h @returns {Record<string, (p: any) => any>} */
export function botsParsers({ bad }) {
  const ID = /^[\w.:-]{1,128}$/;
  const idOf = (/** @type {unknown} */ v, /** @type {string} */ message) => {
    if (typeof v !== 'string' || !ID.test(v)) throw bad(message);
    return v;
  };
  const numberOf = (/** @type {unknown} */ v) => {
    if (!Number.isSafeInteger(v) || /** @type {number} */ (v) < 1) throw bad('Pick one of the bot’s items.');
    return /** @type {number} */ (v);
  };
  const textOf = (/** @type {unknown} */ v) => {
    if (typeof v !== 'string' || !v.trim() || v.length > BOTS_TEXT_MAX) throw bad('Write a message for the bot.');
    return v;
  };
  const BOT = 'That isn’t one of your bots.';
  const item = (/** @type {any} */ p) => ({ botId: idOf(p.botId, BOT), number: numberOf(p.number), text: textOf(p.text) });
  const ask = (/** @type {any} */ p) => ({ botId: idOf(p.botId, BOT), askId: idOf(p.askId, 'That request isn’t waiting any more.') });
  return {
    'bots.state': () => ({}),
    'bots.item.answer': item,
    'bots.item.comment': item,
    'bots.ask.allow': ask,
    'bots.ask.ignore': ask,
    'bots.chat.open': (p) => {
      if (p.role !== 'home' && p.role !== 'side') throw bad('Open the bot’s Home Chat or a new side chat.');
      return { botId: idOf(p.botId, BOT), role: p.role };
    },
    'bots.group.post': (p) => ({ groupId: idOf(p.groupId, 'That isn’t one of your groups.'), text: textOf(p.text) }),
  };
}
