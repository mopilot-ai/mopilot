// A press in a chat whose answer stands beside it (its changes, a plan, an agent's page), made where nothing stands beside the chat.
import { native } from '../lib/native';
import { t } from '../lib/i18n';
import { get, toast, toastFailure } from '../store/core';
import { hasSidePane, inQuickChat } from '../store/split';

const FAILED = "Couldn't open the chat";

/**
 * Runs `open`, which puts the answer beside the chat, where it is seen. Quick Chat has nothing beside it, so the chat opens
 * in the app; a page that shows a chat of its own (MoMo, Bots) says it can't. `chatId` null: Home, which has a side pane.
 */
export function besideChat(chatId: string | null, open: () => void): void {
  if (!chatId || (!inQuickChat() && hasSidePane(get()))) return open();
  if (!inQuickChat()) return toast(t('This page has no side panel to show it in'));
  void native.win.quickChatOpen(chatId).then((r) => void (r.ok || toast(r.error ?? FAILED, 'error')), toastFailure(FAILED));
}
