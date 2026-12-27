// The chat actions every surface shares (the chat menu, the keyboard shortcuts and the command palette): one handler each, so a surface never carries a copy.
import { forkThread, archiveThread, renameThread } from '../store/actions';
import { set as setState, get as getState, toast, toastFailure } from '../store/core';
import { isTerminalThread } from '../harness/types';
import { onMachineNow } from '../lib/hostChats';
import { native } from '../lib/native';
import { errorText } from '../lib/ignored';
import { stripInjectedContext } from '../lib/format';

export const pinChat = (id: string) => setState((s) => ({ pinned: { ...s.pinned, [id]: !s.pinned[id] } }));
export const markChatUnread = (id: string, unread = true) => setState((s) => ({ unread: { ...s.unread, [id]: unread } }));
export const forkChat = (id: string) => forkThread(id).catch(toastFailure("Couldn't fork the chat"));
export const archiveChat = (id: string) => archiveThread(id).catch(toastFailure("Couldn't archive the chat"));

/** Why the chat can't ever move to another project (a few words), or null: the dialog says what holds it for now. */
export function moveBlocked(id: string): string | null {
  if (onMachineNow(id)) return 'Not on a machine chat';
  return isTerminalThread(id) ? 'A terminal chat stays in its folder' : null;
}

/** The message a chat started with, what its title is written from: its row's, else the first one this window has loaded. */
function firstMessage(id: string): string {
  const row = stripInjectedContext(getState().threads[id]?.preview || '').trim();
  if (row) return row;
  for (const turn of getState().runtime[id]?.turns ?? []) {
    for (const item of turn.items) {
      if (item.type !== 'userMessage') continue;
      const text = item.content
        .flatMap((c) => (c.type === 'text' ? [c.text] : []))
        .join('\n')
        .trim();
      if (text) return text;
    }
  }
  return '';
}

/** Why the chat's title can't be written again right now (a few words), or null. */
export function regenerateTitleBlocked(id: string): string | null {
  if (onMachineNow(id)) return 'Not on a machine chat';
  if (isTerminalThread(id)) return 'This chat has no agent';
  return firstMessage(id) ? null : 'No message to name';
}

const writing = new Set<string>();

/**
 * Write the chat a new title from its first message, on the agent it runs on, and name it so. Only this explicit action
 * replaces a name the user typed; a failure leaves the name as it was and says why.
 */
export async function regenerateChatTitle(id: string): Promise<void> {
  const why = regenerateTitleBlocked(id);
  if (why) return void toast(`Couldn't regenerate the title: ${why.toLowerCase()}`, 'error');
  // a second click while the first is writing waits for it
  if (writing.has(id)) return;
  writing.add(id);
  const had = getState().threads[id]?.name;
  toast('Writing a new title…');
  try {
    const { name } = await native.chats.writeTitle(id, firstMessage(id));
    // a chat closed or deleted meanwhile is not named, and a name typed meanwhile stays
    const now = getState().threads[id];
    if (now && now.name === had) await renameThread(id, name);
  } catch (error) {
    toast(`Couldn't regenerate the title: ${errorText(error)}`, 'error');
  } finally {
    writing.delete(id);
  }
}
