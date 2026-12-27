// Workers cut off by quitting: once the bots open again, an item still in progress whose worker was in a turn when MoPilot closed goes under Needs you ("Its worker stopped when MoPilot closed.") with Continue, which sends that worker on in its own chat. No Electron imports.

const CUT_ASK = Object.freeze({ text: 'Its worker stopped when MoPilot closed.', options: ['Continue'] });
const keyOf = (botId, number) => `cutoff:${botId}:${number}`;
const failure = (code, message) => Object.assign(new Error(message), { code });

/**
 * @param {{ need: () => any, sync: () => any, enabled: () => boolean, botChats: any, updateItem: (botId: string, n: number, patch: object, o?: object) => any,
 *           lastRunning: (store: any) => string[], broadcast: (channel: string) => void, onError: (e: Error) => void }} o
 *           `lastRunning`: the chats in a turn when MoPilot last closed, once (turnsNow.cjs)
 */
function createCutOff({ need, sync, enabled, botChats, updateItem, lastRunning, broadcast, onError }) {
  /** The chats of an item that the quit cut off and nobody has sent on yet. */
  const cutChats = (s, botId, number) => {
    try {
      const list = JSON.parse(s.setting.get(keyOf(botId, number)) || '[]');
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  };
  const keep = (s, botId, number, chats) => s.setting.set(keyOf(botId, number), JSON.stringify(chats));

  /** Puts each in-progress item whose worker the quit cut off under Needs you; run as the bots open. */
  function recover() {
    if (!enabled()) return 0;
    const s = sync();
    if (!s) return 0;
    const cut = new Set(lastRunning(s));
    let marked = 0;
    for (const bot of cut.size ? s.bots.list() : []) {
      for (const item of s.items.list(bot.id)) {
        if (item.status !== 'working') continue;
        const chats = s.items
          .links(item.uid)
          .filter((l) => l.kind === 'session' && cut.has(l.ref) && botChats.isUsable(l.ref))
          .map((l) => l.ref);
        if (!chats.length) continue;
        try {
          updateItem(bot.id, item.number, { status: 'needs_you', ask: CUT_ASK }, { actor: 'mopilot' });
          keep(s, bot.id, item.number, chats);
          marked += 1;
        } catch (error) {
          onError(error);
        }
      }
    }
    if (marked) broadcast('molly:changed');
    return marked;
  }

  /** Whether the item waits for Continue because its worker was cut off: a question the bot asked since is its own. */
  const isCutOff = (s, botId, item) =>
    item.status === 'needs_you' && item.ask?.text === CUT_ASK.text && cutChats(s, botId, item.number).length > 0;

  /** Sends each cut-off worker of the item on in its own chat and puts the item back to working. */
  async function resume(botId, number) {
    const s = need();
    const item = s.items.get(botId, number);
    if (!item) throw failure('not_found', `No item #${number}.`);
    let left = cutChats(s, botId, number).filter((id) => botChats.isUsable(id));
    if (!left.length) throw failure('no_chat', 'Its worker chat is gone. Close the item or start the work again.');
    for (const chatId of [...left]) {
      await botChats.tell(
        chatId,
        `MoPilot closed while you were working on item #${number}. Carry on where you stopped, and report on the item when you are done.`,
        'Carry on',
      );
      // one already sent on is not sent on twice when a later one fails and Continue is pressed again
      left = left.filter((id) => id !== chatId);
      keep(s, botId, number, left);
    }
    const saved = updateItem(botId, number, { status: 'working', ask: null }, { actor: 'owner' });
    broadcast('molly:changed');
    return saved;
  }

  return { recover, isCutOff, resume };
}

module.exports = { createCutOff };
