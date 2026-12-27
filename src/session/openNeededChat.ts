// Opening a chat named by a notification or the attention feed: one of this window's chats opens at once; one only a machine's Host lists is taken in first, and one this window has not listed yet opens by its id.
import type { AttentionItem } from '../../shared/attention.mjs';
import { attentionNow, readAttention } from '../lib/attention';
import { get } from '../store/core';
import { navigate } from '../store/panes';
import { openMachineChat } from './openMachineChat';
import { chatRoute } from '../lib/botChatRoute';

/** Whether the chat opened: false for a name nothing lists. */
export async function openNeededChat(chatId: string, item?: AttentionItem): Promise<boolean> {
  if (get().threads[chatId]) return navigate(chatRoute(chatId)), true;
  const named = (i: AttentionItem) => i.chatId === chatId;
  const found = item ?? attentionNow().find(named) ?? (await readAttention()).find(named);
  // a name nothing lists (a deleted chat's old notification) opens nothing
  if (!found) return false;
  if (!found.host) return navigate(chatRoute(chatId)), true;
  await openMachineChat(found.host.machineId, found.host.chatId, 'here', { title: found.title, machineName: found.machine ?? undefined });
  return true;
}
