/** The hash (without '#') that opens a window on this chat. */
export function threadHash(id: string): string;

/** The URL scheme the app answers to (the macOS Quick Actions open `mopilot://chat/new?...`). */
export const APP_SCHEME: string;
/** The most text one link may carry into a draft, and the most files it may name. */
export const LINK_TEXT_MAX: number;
export const LINK_FILES_MAX: number;
/** What a `mopilot://chat/new` link asks for, or null when it is no such link. */
export function parseNewChatLink(url: unknown): { text: string; folder: string | null; files: string[] } | null;
/** The longest chat id a link may carry. */
export const CHAT_ID_MAX: number;
/** The link that opens one chat (`mopilot://chat/<id>`). */
export function chatLink(id: string): string;
/** The chat id a `mopilot://chat/<id>` link names, or null for any other link. */
export function parseChatLink(url: unknown): string | null;
