// The agent of a bot nobody named one for: the app picks it as the bot is made, and once more as the bot's first chat is made when that one cannot run here, because what can run may change in between (an agent still being checked as the app opened, one signed in to since). A bot whose owner picked its agent, or that has a chat, keeps what it has.

const keyOf = (/** @type {string} */ botId) => `agent:picked:${botId}`;

/**
 * @param {{ need: () => any, update: (botId: string, patch: { harness: string }) => any, pickAgent?: () => Promise<string>,
 *           agentRuns?: (kind: string) => Promise<boolean>, onError: (e: Error) => void }} o `pickAgent`: the agent a bot without one gets now; `agentRuns`: whether an agent can run here now
 */
function createAgentPick({ need, update, pickAgent, agentRuns, onError }) {
  /** Remembers the agent the app picked: another one on the bot later is its owner's. @template {{ id: string, harness: string }} B @param {B} bot */
  function note(bot) {
    need().setting.set(keyOf(bot.id), bot.harness);
    return bot;
  }
  /** The bot its first chat is made for, on an agent that can run when there is one. @param {any} bot */
  async function settle(bot) {
    if (!pickAgent || !agentRuns || need().setting.get(keyOf(bot.id)) !== bot.harness) return bot;
    try {
      if (await agentRuns(bot.harness)) return bot;
      const harness = await pickAgent();
      return harness === bot.harness ? bot : note(update(bot.id, { harness }));
    } catch (e) {
      // the chat is made on the agent the bot has, whose own refusal is said there
      onError(/** @type {Error} */ (e));
      return bot;
    }
  }
  return { note, settle };
}

module.exports = { createAgentPick };
