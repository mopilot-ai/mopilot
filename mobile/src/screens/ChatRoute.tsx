// The open chat as the app's stack draws it: the chat screen with the messages the phone holds for this chat, read from the outbox here so a message queued, sent or accepted draws the chat and not the app root or the home under it (#4986), and the one question about notifications, asked at the end of a reply.
import { type ComponentProps, memo, useMemo } from 'react';
import { usePerfRender } from '../perfLog';
import { useOutbox } from '../outboxView';
import { NotificationsCard } from '../push/NotificationsCard';
import type { PushController, PushUi } from '../push/controller';
import { Thread } from './Thread';
import { SubsessionsContext } from '../presentation/subchats';
import { subsessionsOf } from '../useChatTrail';

type ThreadProps = ComponentProps<typeof Thread>;

/** `pair` is the computer the chat is on (the selected one, or the last one while it is away). */
export const ChatRoute = memo(function ChatRoute({
  pair,
  push,
  pushUi,
  chats,
  fresh = true,
  ...thread
}: Omit<ThreadProps, 'queued' | 'notify' | 'elsewhere' | 'ended'> & {
  pair: string | null | undefined;
  push?: PushController;
  pushUi?: PushUi;
  /** The chat list, from which this screen reads the chats its own chat started: a covered screen of the stack keeps its own. */
  chats?: Parameters<typeof subsessionsOf>[0];
  /** The list was read on this connection. */
  fresh?: boolean;
}) {
  usePerfRender('ChatRoute');
  const outbox = useOutbox(thread.runtime);
  const queued = useMemo(
    () => outbox.filter((item) => item.chatId === thread.chatId && item.pairId === pair),
    [outbox, thread.chatId, pair],
  );
  // asked once a reply has finished, when a notification can mean something; "Not now" is remembered, and a refusal in the system's settings is Settings' to say
  const ask = push && pushUi?.step === 'explain' ? <NotificationsCard push={push} step={pushUi.step} busy={pushUi.busy} /> : undefined;
  // a list not read on this connection (the computer is away, or just back) is the last one read: no state is claimed from it.
  // Read on every draw: whether a running chat has gone quiet depends on the time, not only on the list
  const rows = subsessionsOf(chats, thread.chatId);
  const known = !thread.offline && fresh;
  const children = known ? rows : rows.map((row) => ({ ...row, state: '', waiting: false, group: undefined }));
  const elsewhere = known && !!chats?.some((chat) => chat.id !== thread.chatId && chat.state === 'waiting');
  const ended = known ? chats?.find((chat) => chat.id === thread.chatId)?.ended : undefined;
  return (
    <SubsessionsContext.Provider value={children}>
      <Thread {...thread} queued={queued} notify={ask} elsewhere={elsewhere} ended={ended} />
    </SubsessionsContext.Provider>
  );
});
