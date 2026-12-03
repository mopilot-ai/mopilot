export declare const BOT_META_KEY: 'bot';
export declare const BOT_ROLE_KEY: 'botRole';
export declare const BOT_ITEM_KEY: 'botItem';
export declare const BOT_ROLES: readonly ['home', 'side', 'worker', 'ask', 'group', 'look', 'tidy'];
export declare const BOT_RUN_ROLES: readonly ['look', 'tidy'];
export declare function botOfMeta(meta: unknown): string | null;
export declare function isBotMeta(meta: unknown): boolean;
export declare function botRoleOf(meta: unknown): 'home' | 'side' | 'worker' | 'ask' | 'group' | 'look' | 'tidy' | null;
export declare function botItemOf(meta: unknown): number | null;
export declare function botChatMeta(o: {
  botId: string;
  role: 'home' | 'side' | 'worker' | 'ask' | 'group' | 'look' | 'tidy';
  item?: number | null;
}): {
  bot: string;
  botRole: 'home' | 'side' | 'worker' | 'ask' | 'group' | 'look' | 'tidy';
  botItem?: number;
};
export declare function isOwnChatMeta(meta: unknown): boolean;
