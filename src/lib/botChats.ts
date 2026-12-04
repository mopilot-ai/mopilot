// The bots' own chats in a window (chat meta `bot`, kept in the store's botChats map by lib/chatMeta.ts): no list of chats shows them, as with MoMo's, and the Bots page shows them under their bot.

/** chat id -> the bot id that owns it. */
export type BotChats = Readonly<Record<string, string>> | undefined;

/** Whether chat `id` is a bot's, which no ordinary list of chats shows. */
export const isBotChat = (botChats: BotChats, id: string | null | undefined): boolean => !!id && !!botChats && Object.hasOwn(botChats, id);

/**
 * Whether `id` is a bot's chat or a later native session of one (a harness lists a switched chat's segments by their
 * own ids): no ordinary list shows either.
 */
export function botOwned(botChats: BotChats, segments: Readonly<Record<string, readonly { nativeId: string }[]>> | undefined, id: string) {
  if (isBotChat(botChats, id)) return true;
  for (const owner of Object.keys(botChats ?? {})) if (segments?.[owner]?.some((s) => s.nativeId === id)) return true;
  return false;
}

/** Whether a chat belongs to an app assistant (MoMo or a bot): the rule every ordinary list hides by. */
export const isOwnChat = (
  momoChats: Readonly<Record<string, string>> | undefined,
  botChats: BotChats,
  id: string | null | undefined,
): boolean => !!id && ((!!momoChats && Object.hasOwn(momoChats, id)) || isBotChat(botChats, id));

/** isOwnChat for a chat or any later native session of one. */
export function ownOwned(
  momoChats: Readonly<Record<string, string>> | undefined,
  botChats: BotChats,
  segments: Readonly<Record<string, readonly { nativeId: string }[]>> | undefined,
  id: string,
) {
  if (isOwnChat(momoChats, botChats, id)) return true;
  for (const map of [momoChats ?? {}, botChats ?? {}])
    for (const owner of Object.keys(map)) if (segments?.[owner]?.some((s) => s.nativeId === id)) return true;
  return false;
}
