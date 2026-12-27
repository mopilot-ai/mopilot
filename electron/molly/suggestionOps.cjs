// A bot's suggestions as the owner and the bot meet them: the bot adds one line (never a repeat of one the owner dismissed), the owner dismisses it or starts it as an item, which tells the bot. No Electron imports.

const { cleanLine, TITLE_MAX } = require('../../shared/molly/items.mjs');
const { prefixUnits } = require('../../shared/textPrefix.mjs');

const failure = (code, message) => Object.assign(new Error(message), { code });

/** @param {{ need: () => any, requireBot: (id: string) => any, addItem: (botId: string, input: object) => any, begin: (bot: any, item: any, text: string) => Promise<any>, broadcast: (channel: string) => void, newId: () => string }} o `begin`: tells the bot to start on a planned item (ownerSays.cjs) */
function createSuggestionOps({ need, requireBot, addItem, begin, broadcast, newId }) {
  return {
    suggest: (botId, text) => {
      const s = need();
      requireBot(botId);
      const clean = cleanLine(text, 240);
      if (!clean) throw failure('bad_suggestion', 'A suggestion needs words.');
      const row = s.suggestions.add({ id: newId(), botId, text: clean });
      if (row) broadcast('molly:changed');
      return row;
    },
    dismissSuggestion: (botId, id) => {
      const row = need().suggestions.dismiss(botId, id);
      broadcast('molly:changed');
      return row;
    },
    startSuggestion: async (botId, id) => {
      const s = need();
      const bot = requireBot(botId);
      const suggestion = s.suggestions.list(botId, { includeDismissed: true }).find((x) => x.id === id);
      if (!suggestion) throw failure('not_found', 'No such suggestion.');
      // a suggestion may be longer than a title: the whole of it is the item's description
      const title = suggestion.text.length > TITLE_MAX ? `${prefixUnits(suggestion.text, TITLE_MAX - 1).trimEnd()}…` : suggestion.text;
      const item = addItem(botId, {
        title,
        description: title === suggestion.text ? null : suggestion.text,
        source: 'suggestion',
        status: 'planned',
      });
      s.suggestions.start(botId, id, item.number);
      return begin(bot, item, `Yes to your suggestion: ${suggestion.text}\nIt is item #${item.number} now. Please start on it.`);
    },
  };
}

module.exports = { createSuggestionOps };
