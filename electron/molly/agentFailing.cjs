// A turn of a bot's own chat (Home Chat, room or worker) that fails because its agent is signed out or out of usage is remembered for the bot, so its pages say so as they do for a message that could not be sent. No Electron imports.

const { noteAgentProblem, agentProblemOf } = require('./undelivered.cjs');

/**
 * @param {{ sync: () => any, botChats: any, broadcast: (channel: string) => void }} o `sync`: the open bots store, or null while Bots are off
 * @returns {(chatId: string, failure: { signal?: unknown, message?: unknown }) => void} the controller's onFailure listener
 */
function createAgentFailing({ sync, botChats, broadcast }) {
  return (chatId, failure) => {
    const botId = botChats.botOf(chatId);
    const s = botId ? sync() : null;
    if (!s?.bots.get(botId)) return;
    const before = agentProblemOf(s, botId);
    noteAgentProblem(s, botId, {
      code: typeof failure?.signal === 'string' ? failure.signal : undefined,
      message: typeof failure?.message === 'string' ? failure.message : '',
    });
    if (agentProblemOf(s, botId) !== before) broadcast('molly:changed');
  };
}

module.exports = { createAgentFailing };
