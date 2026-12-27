// Whether a composer offers "Chrome tab", and why a chat can't take one: the user's Chrome is on this Mac and only MoPilot's own connection to it hands a tab over.
import { useEffect } from 'react';
import { HARNESS_TRAITS } from '../../harness/family';
import { useStore } from '../../store/core';
import { newChatFamily } from '../../store/chats';
import { readPickTime, useChromePick } from '../../store/chromePick';
import { useSessionField } from '../../store/session/useSession';
import { useChatMachine } from '../../lib/chatMachine';
import { isMomoChat } from '../../lib/momoChats';

/** The other ways a chat drives the user's Chrome (shared/controllerPlan.mjs), as the menu names them. */
const OTHER: Record<string, string> = {
  'claude-in-chrome': 'Claude in Chrome',
  'codex-browser-plugin': 'the Browser plugin',
  'your-chrome': 'Your Chrome',
};

/**
 * Null: not offered (the chat runs on another machine or in the cloud, or is MoMo's). `off`: this chat can't take one, and why. `ready`: it has MoPilot's
 * connection to Chrome; without it main says what is missing when the user asks. `later`: they pick the tab once the message is sent. `menuOpen`: read again as
 * the menu opens, as the extension may have connected or updated since.
 */
export function useChromePickOffer(
  threadId: string | null,
  { momo = false, menuOpen = false } = {},
): { off: string | null; ready: boolean; later: boolean } | null {
  const { machine, pending } = useChatMachine(threadId);
  const elsewhere = useStore((s) => (threadId ? isMomoChat(s.momoChats, threadId) : !!s.newChatHost || !!s.newChatCloudEnv));
  // a new chat has no plan yet: only a harness that runs Claude in Chrome itself, with "Use Claude in Chrome" on, is known to bring its own
  const own = useStore((s) => !threadId && s.prefs?.claudeInChrome === true && HARNESS_TRAITS[newChatFamily(s)].nativeChrome);
  const plan = useSessionField(threadId, (s) => s.controllerPlan);
  const atOnce = useChromePick((s) => s.atOnce);
  useEffect(() => {
    if (menuOpen && !threadId) void readPickTime();
  }, [menuOpen, threadId]);
  if (momo || elsewhere || machine || pending) return null;
  const bu = own ? 'claude-in-chrome' : plan?.bu;
  const other = bu ? OTHER[bu] : undefined;
  return { off: other ? `This chat uses ${other}` : null, ready: bu === 'mopilot-chrome', later: !threadId && !atOnce };
}
