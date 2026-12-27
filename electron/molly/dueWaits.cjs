// The tick of due waits: each open time or repeating wait whose moment has come is told to its chat, once; a wait whose chat is gone is delivered in the bot's Home Chat, one whose bot is paused waits until it is resumed, one whose bot is gone ends, and one whose tries are used waits under Needs you with its cause. Turning Bots off stops the pass between waits. No Electron imports.

const { markUndelivered, undeliveredOf, SEND_TRIES, noteAgentProblem, clearAgentProblem } = require('./undelivered.cjs');
const { chatForWait } = require('./waitChat.cjs');

/** @param {{ enabled: () => boolean, sync: () => any, botChats: any, rhythms: any, broadcast: (channel: string) => void, now: () => number }} o */
function createDueWaits({ enabled, sync, botChats, rhythms, broadcast, now }) {
  let ticking = false;
  return {
    async tick() {
      if (ticking || !enabled()) return;
      const s = sync();
      if (!s) return;
      ticking = true;
      try {
        for (const wait of s.waits.due()) {
          // Bots turned off during the pass: nothing more is delivered
          if (!enabled()) break;
          // one whose tries are used waits under Needs you for the owner's Try again
          if (undeliveredOf(wait)) continue;
          const bot = s.bots.get(wait.botId);
          if (!bot) {
            s.waits.settle(wait.id, 'canceled', 'bot deleted');
            continue;
          }
          if (bot.paused) continue;
          try {
            const chatId = await chatForWait(s, botChats, bot, wait);
            await botChats.tell(chatId, wait.prompt, wait.kind === 'repeat' ? `Scheduled: ${wait.ref}` : 'A wait is due');
            clearAgentProblem(s, bot.id);
            if (wait.kind === 'repeat') s.waits.reschedule(wait.id, rhythms.nextRepeat(wait));
            else s.waits.settle(wait.id, 'fired');
            broadcast('molly:changed');
          } catch (error) {
            noteAgentProblem(s, bot.id, error);
            const after = s.waits.attempted(wait.id);
            if (after?.status === 'open' && after.attempts >= SEND_TRIES) {
              markUndelivered(s, after, error, now());
              broadcast('molly:changed');
            }
          }
        }
      } finally {
        ticking = false;
      }
    },
  };
}

module.exports = { createDueWaits };
