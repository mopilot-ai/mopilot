// What the person said to the idle-cache line (components/composer/IdleCacheNotice.tsx): dismissed for a chat until its next message, also after a reload, and no more after three chats.
import { noteIgnored } from './ignored';

const KEY = 'mopilot.idleCacheDismissed';
/** Chats the person dismissed it in, after which it is not shown again (kept in the prefs, with the app's other one-time hints). */
export const IDLE_CACHE_HINT_CHATS = 3;
/** The chats whose dismissal is remembered: the newest of them. */
const KEPT = 100;

function read(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (error) {
    noteIgnored('read where the idle-cache line was dismissed', error);
    return {};
  }
}

/** The cache stamp (the chat's last request) the line was dismissed for in `chatId`, or null. */
export function dismissedStamp(chatId: string): number | null {
  const stamp = read()[chatId];
  return typeof stamp === 'number' ? stamp : null;
}

/** The line is dismissed in `chatId` for the idle period that began at `stamp`: its next message ends that period. */
export function rememberDismissed(chatId: string, stamp: number) {
  try {
    const next = { ...read(), [chatId]: stamp };
    const keep = Object.entries(next).slice(-KEPT);
    window.localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(keep)));
  } catch (error) {
    noteIgnored('remember where the idle-cache line was dismissed', error);
  }
}

/** The chats the line was dismissed in, with `chatId` added: three of them turn it off. */
export function dismissedIn(chats: readonly string[] | undefined, chatId: string): string[] {
  const all = chats ?? [];
  return (all.includes(chatId) ? [...all] : [...all, chatId]).slice(-IDLE_CACHE_HINT_CHATS);
}
