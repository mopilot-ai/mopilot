// Owns the new-session sheet and its optimistic first message through start, acknowledgement and account changes.
import { useState } from 'react';
import type { FirstMessage, MobileSnapshot } from './contracts';
import { draftKey } from './presentation/drafts';
import { clearHandoff, nextShareSelection } from './share/handoff';
import { useAskedNewChat } from './useAskedNewChat';
import { useLanding } from './useLanding';

export function useSessionStart(state: MobileSnapshot) {
  const account = state.user?.id;
  const owner = JSON.stringify([account, state.selectedPair]);
  const [creatingFor, setCreatingFor] = useState<string>();
  const { creating, asked, ask } = useAskedNewChat(creatingFor, account);
  const landing = useLanding(creating, () => setCreatingFor(account));
  const [starting, setStarting] = useState<{ id: string; text: string; pictures?: string[] } | null>(null);
  const [first, setFirst] = useState<(FirstMessage & { chatId: string; owner: string }) | null>(null);
  if (starting !== null && !creating) setStarting(null);
  if (first && first.owner !== owner) setFirst(null);
  return {
    creating,
    asked,
    landing,
    starting,
    closeNewChat: () => (clearHandoff(), setCreatingFor(undefined)),
    createChat: (id: string) => (nextShareSelection(), ask(id), setCreatingFor(id)),
    sending: (text: string | null, id?: string, pictures?: string[]) => setStarting(text !== null && id ? { id, text, pictures } : null),
    openStart: (chatId: string, sent: FirstMessage) => {
      setStarting(null);
      setFirst({ chatId, owner, ...sent });
      setCreatingFor(undefined);
    },
    firstFor: (chatId: string) => (first?.chatId === chatId && first.owner === owner ? first : undefined),
    newChatKey: draftKey(account, state.selectedPair, '\u0000new'),
  };
}
