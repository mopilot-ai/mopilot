// The chat whose message box a picture's notes go to, or nothing where none can take them.
import { createContext, useContext } from 'react';
import { AgentChatContext } from '../../agents/AgentChatContext';
import { takesInput } from '../../../lib/composerPresence';

/** Set around the file viewer alone, to its chat (null is the new-chat composer): a transcript names its own. */
export const NotesChat = createContext<string | null | undefined>(undefined);

export interface NotesTarget {
  chatId: string | null;
}

export function useNotesTarget(): NotesTarget | undefined {
  const viewer = useContext(NotesChat);
  const transcript = useContext(AgentChatContext) || undefined;
  const chatId = viewer === undefined ? transcript : viewer;
  return chatId !== undefined && takesInput(chatId) ? { chatId } : undefined;
}
