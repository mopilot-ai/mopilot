// What a chat's scheduled-task tools ask of the app: the card before a task is deleted, and, for a command that will run by itself ("Only run if"), the chat's permission anchor, whether anyone is watching it, and the card that shows the whole command.
const { desktop: editionDesktop } = require('../../shared/edition.json');
const { isMomoMeta } = require('../../shared/momoChat.mjs');
const { isBotMeta } = require('../../shared/molly/chat.mjs');

/**
 * @param {any} live main's `live`: its chats, controller and computer use (the anchor and the approval broker are computer use's)
 */
function scheduleToolAsks(live) {
  /** One card in the chat; the answer as the tools read it. */
  const ask = async (chatId, signal, kind, card) => {
    const broker = live.computerUse?.broker;
    if (!broker) return 'unavailable';
    const answer = await broker.ask(chatId, kind, { harness: live.controller.ref(chatId).kind, ...card }, { signal });
    return answer ? (answer.decision === 'allow' ? 'allow' : 'deny') : 'unanswered';
  };
  return {
    // delete_scheduled_task: the card every time, as for any action that can't be undone
    confirmDelete: (chatId, signal, task) =>
      ask(chatId, signal, 'computerConfirm', {
        app: { bundleId: editionDesktop.appId, name: editionDesktop.name },
        verb: `delete the scheduled task "${String(task.name).slice(0, 60)}"`,
        summary: 'It stops running and its run history is removed.',
        allowAlways: false,
        tool: 'delete_scheduled_task',
      }),
    // the anchor the chat's own shell command runs under (asked only once `unwatched` found someone watching, which needs computer use)
    anchorOf: (chatId) => live.computerUse.cu.anchor(chatId),
    // why no one is watching a chat, or null: MoMo's chat and a bot's (its request chats, answering Slack and the like) never are; any other by computer use's own check (a scheduled run, a sub-agent, a turn MoPilot started, an idle Mac)
    unwatched: async (chatId, ctx) => {
      const meta = live.chats?.records.get(chatId)?.meta;
      if (isMomoMeta(meta)) return 'it is MoMo’s';
      if (isBotMeta(meta)) return 'it is a bot’s';
      const cu = live.computerUse?.cu;
      return cu ? cu.unattended(chatId, ctx) : 'MoPilot could not tell';
    },
    // the whole command, above the other details, answered by a person
    confirmGate: (chatId, signal, card) => ask(chatId, signal, 'scheduleGate', { ...card, tool: 'only_run_if' }),
  };
}

module.exports = { scheduleToolAsks };
