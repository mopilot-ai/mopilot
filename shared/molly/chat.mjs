// A bot's own chats, marked in chat meta: which bot owns a chat, what the chat is for (its Home Chat, a side chat, or a worker), and the item a worker is for. Every list of chats hides them, as MoMo's own are hidden.

/** The chat meta key that names the bot a chat belongs to (a bot record id). */
export const BOT_META_KEY = 'bot';
/** The chat meta key with the chat's place under the bot: 'home', 'side', 'worker', a conversation from outside ('ask'), its chat in a group ('group'), or a background run ('look', 'tidy'). */
export const BOT_ROLE_KEY = 'botRole';
/** The chat meta key with the item number a worker chat works on, or null. */
export const BOT_ITEM_KEY = 'botItem';

/** The roles a bot chat can have. */
export const BOT_ROLES = Object.freeze(['home', 'side', 'worker', 'ask', 'group', 'look', 'tidy']);
/** The roles of a background run's chat: it reads only, and the page shows it as a run, not a chat. */
export const BOT_RUN_ROLES = Object.freeze(['look', 'tidy']);

/** The bot that owns a chat, or null (a coding chat, or a bot chat whose id was lost). */
export function botOfMeta(meta) {
  if (!meta || typeof meta !== 'object') return null;
  const id = meta[BOT_META_KEY];
  return typeof id === 'string' && id ? id : null;
}

import { isMomoMeta } from '../momoChat.mjs';

/** Whether a chat's meta marks it as a bot's chat, which no list of chats shows. */
export function isBotMeta(meta) {
  return botOfMeta(meta) !== null;
}

/** A bot chat's role, or null for a coding chat or one with no valid role. */
export function botRoleOf(meta) {
  if (!isBotMeta(meta)) return null;
  const role = meta[BOT_ROLE_KEY];
  return BOT_ROLES.includes(role) ? role : null;
}

/** The item number a worker chat is for, or null. */
export function botItemOf(meta) {
  if (!isBotMeta(meta)) return null;
  const item = meta[BOT_ITEM_KEY];
  return Number.isSafeInteger(item) && item > 0 ? item : null;
}

/** The meta a new bot chat is tagged with before any window hears of it. */
export function botChatMeta({ botId, role, item = null }) {
  if (typeof botId !== 'string' || !botId) throw new Error('A bot chat needs its bot');
  if (!BOT_ROLES.includes(role)) throw new Error(`Unknown bot chat role: ${String(role)}`);
  return {
    [BOT_META_KEY]: botId,
    [BOT_ROLE_KEY]: role,
    ...(Number.isSafeInteger(item) && item > 0 ? { [BOT_ITEM_KEY]: item } : {}),
  };
}

/** Whether a chat belongs to an app assistant (MoMo or a bot): the rule every ordinary list hides by. */
export function isOwnChatMeta(meta) {
  return isMomoMeta(meta) || isBotMeta(meta);
}
