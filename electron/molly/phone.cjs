// The bots as a phone sees them (designs/molly B9): one compact view (each bot's open items with their questions, its held requests and chats; the groups with their latest messages), and the few things a phone does: answer an item's question, comment on it, allow or ignore a held request, open a bot's chat, speak in a group. The phone methods (remote/methods/bots.cjs) call these; nothing here reaches a window.

/** How many messages of each group a phone is sent. */
const PHONE_GROUP_MESSAGES = 20;

/** @param {{ service: any, asks: any, groups: any }} o */
function createBotsPhone({ service, asks, groups }) {
  return {
    view() {
      const state = service.state();
      if (!state.ok) return { ok: false, error: state.error };
      return {
        ok: true,
        bots: state.bots.map((b) => ({
          id: b.id,
          name: b.name,
          purpose: b.purpose,
          paused: b.paused,
          counts: b.counts,
          items: b.items.map((i) => ({
            number: i.number,
            title: i.title,
            status: i.status,
            doneMeans: i.doneMeans,
            ask: i.ask,
            updatedAt: i.updatedAt,
          })),
          held: b.asks
            .filter((a) => a.status === 'held')
            .map((a) => ({ id: a.id, source: a.source, actor: a.actorName ?? a.actor, text: a.text, at: a.createdAt })),
          chats: b.chats
            .filter((c) => c.role === 'home' || c.role === 'worker' || c.role === 'group')
            .map((c) => ({ chatId: c.chatId, role: c.role, item: c.item })),
        })),
        groups: groups.view().map((g) => ({
          id: g.id,
          name: g.name,
          members: g.members.map((m) => m.name),
          messages: g.messages.slice(-PHONE_GROUP_MESSAGES).map((m) => ({
            id: m.id,
            author: m.author === 'owner' ? null : (g.members.find((x) => x.botId === m.author)?.name ?? 'A bot'),
            text: m.text,
            at: m.at,
          })),
        })),
      };
    },
    /** The owner's answer to an item's question: a comment, and the item back to working. */
    answer: (botId, number, text) => service.updateItem(botId, number, { comment: text, status: 'working', ask: null }, { actor: 'owner' }),
    comment: (botId, number, text) => service.updateItem(botId, number, { comment: text }, { actor: 'owner' }),
    allow: (botId, askId) => asks.allow(botId, askId),
    ignore: (botId, askId) => asks.ignore(botId, askId),
    openChat: (botId, role) => service.openChat(botId, role),
    groupPost: (groupId, text) => groups.post(groupId, text),
  };
}

module.exports = { createBotsPhone, PHONE_GROUP_MESSAGES };
