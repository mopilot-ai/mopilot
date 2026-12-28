// A reminder as a bot sets it and its owner handles it: set in the chat that asked, tried again by the owner after it could not be delivered, or canceled. No Electron imports.

const { parseWhen } = require('../../shared/molly/waits.mjs');
const { retryUndelivered } = require('./undelivered.cjs');

const failure = (code, message) => Object.assign(new Error(message), { code });

/**
 * @param {{ need: () => any, requireBot: (id: string) => any, botChats: any, homeHolds: (botId: string, from: string) => string | null, newId: () => string,
 *           now: () => number, deliver: () => void, broadcast: (channel: string) => void }} o `homeHolds`: why the Home Chat would run a
 *           chat's words with less asking; `deliver`: looks at the due waits now
 */
function createWaitOps({ need, requireBot, botChats, homeHolds, newId, now, deliver, broadcast }) {
  const own = (botId, id) => {
    const wait = need().waits.get(id);
    if (!wait || wait.botId !== botId) throw failure('not_found', 'No such wait.');
    return wait;
  };
  return {
    addWait: (botId, { when, prompt, from = null }) => {
      const s = need();
      requireBot(botId);
      const home = botChats.current(botId, 'home');
      if (!home) throw failure('no_chat', "Open the bot's Home Chat first.");
      const row = s.waits.add({
        id: newId(),
        botId,
        // a reminder set in a chat stricter than the Home Chat comes back to that chat instead
        chatId: from && homeHolds(botId, from) ? from : home,
        kind: 'time',
        prompt: String(prompt ?? '').trim() || 'The wait you set is due.',
        dueAt: parseWhen(when, now()),
      });
      broadcast('molly:changed');
      return row;
    },
    /** Try again on a wait that could not be delivered: its tries start over and it is sent now. A paused bot sends nothing. */
    retryWait: (botId, id) => {
      const wait = own(botId, id);
      if (wait.status !== 'open') throw failure('not_found', 'No such wait.');
      const bot = requireBot(botId);
      if (bot.paused) throw failure('paused', `${bot.name} is paused. Resume it, then try again.`);
      const again = retryUndelivered(need(), wait);
      broadcast('molly:changed');
      deliver();
      return again;
    },
    cancelWait: (botId, id) => {
      const row = need().waits.cancel(own(botId, id).id);
      broadcast('molly:changed');
      return row;
    },
  };
}

module.exports = { createWaitOps };
