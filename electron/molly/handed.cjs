// Chats handed to a bot: the owner gives a bot an ordinary chat ("Hand to bot…") with an optional goal. The bot gets an item for it, linked to the chat, and a message in its Home Chat each time that chat finishes a turn, so it follows work it did not start. The chat stays where it is and keeps running; nothing about it changes. No Electron imports.

const { isOwnChatMeta } = require('../../shared/molly/chat.mjs');
const { cleanLine } = require('../../shared/molly/items.mjs');

const { chatForWait } = require('./waitChat.cjs');
const { plainCause, noteAgentProblem, clearAgentProblem } = require('./undelivered.cjs');

const failure = (code, message) => Object.assign(new Error(message), { code });

/**
 * @param {{ need: () => any, sync: () => any, enabled: () => boolean, requireBot: (id: string) => any, chats: any, botChats: any,
 *           addItem: (botId: string, input: object) => any, linkItem: (botId: string, n: number, kind: string, ref: string) => any,
 *           broadcast: (channel: string) => void, newId: () => string, onError: (e: Error) => void }} o
 */
function createHanded({ need, sync, enabled, requireBot, chats, botChats, addItem, linkItem, broadcast, newId, onError }) {
  let checking = false;
  const recordOf = (chatId) => chats.records?.get(chatId) ?? null;

  /** Tells the bot it was handed a chat. */
  async function introduce(botName, home, { ref, prompt, itemNumber }, goal) {
    await botChats.tell(
      home,
      `Your owner handed you a chat to follow: "${prompt}" (chat ${ref}), item #${itemNumber}.${goal ? ` Their goal: ${goal}.` : ''} Read it with read_chat, write on the item what it is doing and what is left, and follow it up with send_message_to_chat when it needs a nudge. You are told each time it finishes a turn.`,
      `${botName} follows a chat`,
    );
  }

  /**
   * Hands one ordinary chat to a bot: an item linked to it, and a wait that wakes the bot when the chat finishes a turn. A
   * bot that could not be told yet is told at a later look, and the answer says why (`notTold`).
   */
  async function hand(botId, chatId, { title = null, goal = null } = {}) {
    const s = need();
    const bot = requireBot(botId);
    const record = recordOf(chatId);
    if (!record || !botChats.isUsable(chatId)) throw failure('not_found', 'That chat is not here any more.');
    if (isOwnChatMeta(record.meta)) throw failure('own_chat', "A bot's or MoMo's own chat cannot be handed to a bot.");
    // before anything is kept: a Home Chat that cannot be made hands nothing over
    const { chatId: home } = await botChats.ensureHome(bot);
    if (s.waits.openFor(botId, 'chat', chatId).length) throw failure('already', `${bot.name} already follows that chat.`);
    const name = cleanLine(title, 120) || 'A chat you handed over';
    const item = addItem(botId, { title: `Follow: ${name}`, doneMeans: cleanLine(goal, 400) || null, source: 'handed' });
    linkItem(botId, item.number, 'session', chatId);
    const wait = s.waits.add({
      id: newId(),
      botId,
      chatId: home,
      kind: 'chat',
      ref: chatId,
      prompt: name,
      itemNumber: item.number,
      spec: { seenAt: record.updatedAt ?? 0 },
    });
    const words = cleanLine(goal, 400);
    let notTold;
    try {
      await introduce(bot.name, home, wait, words);
      clearAgentProblem(s, botId);
    } catch (error) {
      noteAgentProblem(s, botId, error);
      notTold = plainCause(error);
      s.waits.saveSpec(wait.id, { ...wait.spec, untold: { goal: words } });
    }
    broadcast('molly:changed');
    return { item: s.items.get(botId, item.number), wait: s.waits.get(wait.id), ...(notTold ? { notTold } : {}) };
  }

  /** Tells each bot when a chat it follows finished a turn; a closed item or a gone chat ends the following. */
  async function check() {
    if (checking || !enabled()) return;
    const s = sync();
    if (!s) return;
    checking = true;
    try {
      for (const wait of s.waits.open('chat')) {
        // Bots turned off during the pass: nothing more is told
        if (!enabled()) break;
        const bot = s.bots.get(wait.botId);
        const item = s.items.get(wait.botId, wait.itemNumber);
        if (!bot || !item || item.status === 'done' || item.status === 'canceled') {
          s.waits.settle(wait.id, 'canceled', 'item closed');
          continue;
        }
        if (bot.paused) continue;
        // its own chat gone, the bot is told in its Home Chat
        try {
          wait.chatId = await chatForWait(s, botChats, bot, wait);
        } catch (error) {
          onError(error);
          continue;
        }
        const record = recordOf(wait.ref);
        if (!record || !botChats.isUsable(wait.ref)) {
          await botChats
            .tell(
              wait.chatId,
              `The chat you followed for item #${item.number} ("${wait.prompt}") was archived or deleted.`,
              'A followed chat is gone',
            )
            .catch(onError);
          s.waits.settle(wait.id, 'fired', 'chat gone');
          broadcast('molly:changed');
          continue;
        }
        const at = record.updatedAt ?? 0;
        if (wait.spec.untold) {
          try {
            await introduce(bot.name, wait.chatId, wait, wait.spec.untold.goal);
            clearAgentProblem(s, bot.id);
            s.waits.saveSpec(wait.id, { seenAt: at });
          } catch (error) {
            noteAgentProblem(s, bot.id, error);
            onError(error);
          }
          continue;
        }
        if (at <= wait.spec.seenAt || botChats.working(wait.ref)) continue;
        try {
          await botChats.tell(
            wait.chatId,
            `The chat you follow for item #${item.number} ("${wait.prompt}", chat ${wait.ref}) finished a turn. Read it with read_chat and update the item; reply only if your owner must read or decide something.`,
            'A followed chat finished a turn',
          );
          s.waits.saveSpec(wait.id, { ...wait.spec, seenAt: at });
        } catch (error) {
          onError(error);
        }
      }
    } finally {
      checking = false;
    }
  }

  return { hand, check };
}

module.exports = { createHanded };
