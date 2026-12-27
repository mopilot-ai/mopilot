// What the owner does on a bot's items (on the page or a phone) reaches the bot at once: an answer to its question, a comment, an item they opened, a suggestion they started. Each goes into the bot's Home Chat as the owner's own message, so the bot acts on it with their word behind it. No Electron imports.

const { cleanLine, COMMENT_MAX } = require('../../shared/molly/items.mjs');
const { plainCause, noteAgentProblem, clearAgentProblem } = require('./undelivered.cjs');

const failure = (code, message) => Object.assign(new Error(message), { code });
const named = (item) => `item #${item.number} "${item.title}"`;

/**
 * @param {{ need: () => any, requireBot: (id: string) => any, botChats: any, addItem: (botId: string, input: object) => any,
 *           updateItem: (botId: string, n: number, patch: object, o?: object) => any, isCutOff: (s: any, botId: string, item: any) => boolean,
 *           broadcast: (channel: string) => void, words: (botId: string, text: unknown) => void }} o
 */
function createOwnerSays({ need, requireBot, botChats, addItem, updateItem, isCutOff, broadcast, words: noteWords }) {
  /** The owner's words into the bot's Home Chat (made when there is none); throws why in plain words when its agent cannot take them. */
  async function tell(bot, text) {
    const s = need();
    try {
      const { chatId } = await botChats.ensureHome(bot, { kickoff: true });
      await botChats.say(chatId, text);
      clearAgentProblem(s, bot.id);
    } catch (error) {
      noteAgentProblem(s, bot.id, error);
      broadcast('molly:changed');
      throw failure('not_sent', plainCause(error));
    }
  }

  /** Tells the bot to start on a planned item. One it could not be told of stays planned, and the answer says why. */
  async function begin(bot, item, text) {
    try {
      await tell(bot, text);
    } catch (error) {
      return { ...item, notStarted: error.message };
    }
    // the bot may have moved it on already
    const now = need().items.get(bot.id, item.number);
    return now.status === 'planned' ? updateItem(bot.id, item.number, { status: 'working' }, { actor: 'mopilot' }) : now;
  }

  return {
    /**
     * The owner's words on an item: the answer when the bot asked something there (the item goes back to working), else a
     * comment. The bot is told first, so words it never got are not shown as said.
     */
    async say(botId, number, text) {
      const s = need();
      const bot = requireBot(botId);
      const item = s.items.get(botId, number);
      if (!item) throw failure('not_found', `No item #${number}.`);
      const words = cleanLine(text, COMMENT_MAX);
      if (!words) throw failure('bad_comment', 'Write something first.');
      // a folder the owner wrote on an item is one they named to this bot; a clicked option is the bot's own words
      if (!item.ask?.options?.some((option) => cleanLine(option, COMMENT_MAX) === words)) noteWords(botId, words);
      // Continue answers for a worker the quit cut off; anything else said there is a comment
      const answers = item.status === 'needs_you' && !isCutOff(s, botId, item);
      await tell(
        bot,
        answers && item.ask?.text ? `On ${named(item)} you asked: ${item.ask.text}\nMy answer: ${words}` : `On ${named(item)}: ${words}`,
      );
      // a bot quick enough to have changed the item meanwhile keeps its change
      const same = need().items.get(botId, number)?.version === item.version;
      return updateItem(botId, number, answers && same ? { comment: words, status: 'working', ask: null } : { comment: words }, {
        actor: 'owner',
      });
    },
    /** An item the owner opened by hand. */
    open(botId, input = {}) {
      const bot = requireBot(botId);
      for (const field of [input.title, input.description, input.doneMeans]) noteWords(botId, field);
      const item = addItem(botId, { ...input, status: 'planned' });
      const done = item.doneMeans ? ` Done means: ${item.doneMeans.replace(/[.\s]+$/, '')}.` : '';
      return begin(bot, item, `I opened ${named(item)}.${done} Please start on it.`);
    },
    begin,
  };
}

module.exports = { createOwnerSays };
