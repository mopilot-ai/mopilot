// Which harnesses you use, for Accounts & billing's provider order (providerOrder.ts): the one you actually picked for
// new chats (prefs.newChatDefault, set only where it is chosen: Settings, the account menu, Welcome), and when each
// last had a chat turn here (the sidebar's activity time of each chat on its current harness). Never the store's own
// baked fallback (store/chats.ts's savedDefaultHarness), which a never-touched profile already carries: that would
// make Codex outrank a provider you did sign in to, on a profile where nobody chose anything yet.
// MoPilot's own assistants' chats (MoMo's, the bots') are not yours to choose a harness for, so they count for none.
import { useMemo } from 'react';
import { useStore } from '../../../store/core';
import { chatKind } from '../../../store/chats';
import { activityAt, type Active } from '../../../lib/chatActivity';
import { ownOwned } from '../../../lib/botChats';
import type { AppState } from '../../../store/state';

/** The newest activity of each harness kind's chats ('codex', 'claude', 'acp:<id>'), in Unix seconds; `own` chats skipped. */
export function lastUseByKind(
  threads: Record<string, Active>,
  kindOf: (chatId: string) => string,
  own: (chatId: string) => boolean,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, t] of Object.entries(threads)) {
    // MoMo's and the bots' chats (ownOwned, below): their harness is the assistant's, not one you picked
    if (own(id)) continue;
    const kind = kindOf(id);
    out[kind] = Math.max(out[kind] ?? 0, activityAt(t));
  }
  return out;
}

// read on every store change: worked out again only when the chats, their harness switches or which are MoMo's or a
// bot's change, and handed to React as one string, so a page re-renders only when a harness's last use does
const INPUTS = ['threads', 'segments', 'momoChats', 'botChats'] as const;
let cache: { from: Pick<AppState, (typeof INPUTS)[number]>; key: string } | null = null;
const lastUseKey = (s: AppState): string => {
  const last = cache;
  if (last && INPUTS.every((k) => last.from[k] === s[k])) return last.key;
  const own = (id: string) => ownOwned(s.momoChats, s.botChats, s.segments, id);
  const key = JSON.stringify(lastUseByKind(s.threads, (id) => chatKind(id, s), own));
  cache = { from: { threads: s.threads, segments: s.segments, momoChats: s.momoChats, botChats: s.botChats }, key };
  return key;
};

/** The harness you actually chose for new chats (null on a profile where nobody has) and each harness's last use. */
export function useHarnessUse(): { favorite: string | null; lastAt: Record<string, number> } {
  const favorite = useStore((s) => s.prefs.newChatDefault?.harness ?? null);
  const key = useStore(lastUseKey);
  return useMemo(() => ({ favorite, lastAt: JSON.parse(key) as Record<string, number> }), [favorite, key]);
}
