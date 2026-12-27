// Types of shared/host/chatServers.mjs.
export const CHAT_SERVERS_FEATURE: string;
export const CHAT_SERVERS_METHOD: string;
export const CHAT_SERVER_STOP_METHOD: string;
export function chatServerParsers(bad: (message: string) => Error): Record<string, (p: unknown) => { chatId: string; id?: string }>;
export function readChatServers(
  reply: unknown,
): { id: string; name: string; url: string; port: number; status: string; live: boolean; stopping?: boolean }[];
