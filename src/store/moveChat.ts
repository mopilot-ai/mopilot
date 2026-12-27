// Moving a chat to another project, the window's side: which chat's dialog is open, and main told of a `!` command running here.
import { create } from 'zustand';
import { native } from '../lib/native';

/** The chat whose "Move to project" dialog is open. */
export const useMoveChat = create<{ chatId: string | null }>(() => ({ chatId: null }));
export const openMoveChat = (chatId: string) => useMoveChat.setState({ chatId });
export const closeMoveChat = () => useMoveChat.setState({ chatId: null });

/** `work` counts as a command of the chat until it settles, which main holds a move on; a chat not made yet has none. */
export function whileCommand<T>(chatId: string | null, work: () => Promise<T>): Promise<T> {
  if (!chatId) return work();
  native.chats.command(chatId, true);
  return work().finally(() => native.chats.command(chatId, false));
}
