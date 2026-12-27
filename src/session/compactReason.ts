// Why the open chat can't compact right now, read once for the command palette's Compact row (the same decision the context panel's button makes, session/compactBlocked.ts).
import { compactBlocked } from './compactBlocked';

/** A few words, or null when it can. Loaded on use: the palette opens on every chat, and the capability read is only needed while it is open. */
export async function compactReason(chatId: string): Promise<string | null> {
  const [{ capsOf }, { blockedReason }] = await Promise.all([import('../store/session/useCaps'), import('../store/chats')]);
  const caps = await capsOf(chatId);
  return compactBlocked(blockedReason(chatId, 'compact'), caps?.caps.compact?.state ?? null);
}
