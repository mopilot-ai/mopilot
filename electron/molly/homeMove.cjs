// A bot's Home Chat follows the bot's agent: when the owner changes the agent, the chat moves at its next message through the app's own in-place switch (the conversation goes across, and the bot-context block is sent to the new native session). When it cannot move, the page says why in plain words. No Electron imports.

const { parseKind } = require('../../shared/harnessKind.mjs');

const keyOf = (botId) => `home:move:${botId}`;
const same = (a, b) => {
  const x = parseKind(a);
  const y = parseKind(b);
  return !!x && !!y && x.family === y.family && x.basic === y.basic;
};

/** The app's own coded refusals of a switch; every other error (a system or network one included) is not worded. */
const CODED = ['unavailable', 'unknown_harness', 'harness_changed'];

/**
 * Why a switch was refused, in words for the page: only the app's own coded refusals are worded, with the agent's name as
 * the app shows it (`name`) instead of its code name; every other error gets the general line.
 */
function wordsOf(error, kind, name) {
  const message = typeof error?.message === 'string' ? error.message.trim() : '';
  if (!CODED.includes(error?.code) || !message || message.length > 140) return 'The switch could not be made.';
  return message.split(kind).join(name);
}

/**
 * @param {{ need: () => any, requireBot: (id: string) => any, botChats: any, broadcast: (channel: string) => void, agentName?: (kind: string) => string,
 *           moveHome: ((chatId: string, to: { harness: string, model: string | null, effort: string | null }) => Promise<unknown>) | null | undefined }} o
 */
function createHomeMove({ need, requireBot, botChats, moveHome, agentName = () => 'That agent', broadcast }) {
  /** What the page says: the agent the chat is moving to at its next message, or why it stays. Null when there is nothing to say. */
  function view(bot) {
    const s = need();
    /** @type {{ to: string, error: string | null } | null} */
    let saved = null;
    try {
      saved = JSON.parse(s.setting.get(keyOf(bot.id)) || 'null');
    } catch {
      saved = null;
    }
    const home = botChats.list(bot.id).find((c) => c.role === 'home');
    if (!saved || !home || saved.to !== bot.harness || same(home.kind, bot.harness)) return null;
    return saved.error ? { pending: false, error: saved.error } : { pending: true, error: null };
  }
  return {
    /** Asks the app to move the Home Chat to the bot's agent at its next message; records why it could not. */
    async follow(botId) {
      const s = need();
      const bot = requireBot(botId);
      const chatId = botChats.current(botId, 'home');
      if (!chatId) return null;
      let error = null;
      try {
        if (!moveHome) throw Object.assign(new Error('The switch is not available here.'), { code: 'no_switch' });
        await moveHome(chatId, { harness: bot.harness, model: bot.model ?? null, effort: bot.effort ?? null });
      } catch (e) {
        error = wordsOf(e, bot.harness, agentName(bot.harness));
      }
      s.setting.set(keyOf(botId), JSON.stringify({ to: bot.harness, error }));
      broadcast('molly:changed');
      return { to: bot.harness, error };
    },
    view,
    /** Whether a chat of the bot runs on the bot's own agent. */
    runsOn: (chatId, bot) => same(botChats.list(bot.id).find((c) => c.chatId === chatId)?.kind, bot.harness),
    /** A turn ended in the bot's Home Chat: true once the move it waited for has happened (the note is dropped, so pages read again). */
    settle(bot) {
      const s = need();
      if (!s.setting.get(keyOf(bot.id)) || view(bot)) return false;
      s.setting.set(keyOf(bot.id), '');
      return true;
    },
  };
}

module.exports = { createHomeMove };
