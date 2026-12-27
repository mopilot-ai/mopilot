// Where opening a chat lands: a bot's own chat opens on the Bots page, under its bot (the Home Chat on its own tab), while Bots are on; every other chat, and a bot's while they are off, opens as an ordinary chat. One rule for every card, notification, link and deep link that names a chat.
import type { Route } from '../../shared/model/window';
import { isBotChat, type BotChats } from './botChats';
import { botsOn } from './chatMeta';
import { mollyNow } from './mollyNow';

/** Where the window's bot chats are read from: the store registers it at boot (src/lib does not import the store). */
let botChatsNow: () => BotChats = () => undefined;

/** The store tells where its bot chats map is. */
export function readBotChatsFrom(read: () => BotChats): void {
  botChatsNow = read;
}

/** The route that shows chat `chatId`. */
export function chatRoute(chatId: string): Route {
  const botChats = botChatsNow();
  const botId = botsOn() && isBotChat(botChats, chatId) ? botChats![chatId] : null;
  if (!botId) return { name: 'thread', id: chatId };
  const state = mollyNow();
  const role = state?.ok ? state.bots.find((b) => b.id === botId)?.chats.find((c) => c.chatId === chatId)?.role : undefined;
  return role === 'home' ? { name: 'bots', botId, tab: 'chat' } : { name: 'bots', botId, tab: 'chats', chatId };
}
