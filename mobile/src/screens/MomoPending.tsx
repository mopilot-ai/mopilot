// What you sent that MoMo's chat does not record yet, under its rows: sent lines kept until recorded, what the Mac holds for the running turn, and the outbox's own.
import { QueuedMessages } from '../components/QueuedMessages';
import { SentBubble } from '../components/SentBubble';
import type { QueuedSend } from '../outbox';
import type { Sent } from '../presentation/sentMessages';
import { useTranslation } from '../ui/i18n';

export function MomoPending({
  waiting,
  held,
  queued,
  turnOpen,
  calls,
}: {
  /** sends the Mac took whose record is not in the chat yet */
  waiting: Sent[];
  /** the Mac's queue for the running turn, read-only */
  held: QueuedSend[];
  /** the outbox's sends */
  queued: QueuedSend[];
  turnOpen: boolean;
  calls: {
    cancel: (id: string) => void;
    retry: (id: string) => void;
    hold: (id: string, on: boolean) => boolean;
    edit: (id: string, text: string) => boolean;
  };
}) {
  const { t } = useTranslation();
  return (
    <>
      {waiting.map((s) => (
        <SentBubble key={`sent:${s.id}`} id={`sent:${s.id}`} text={s.text} />
      ))}
      {held.length > 0 && (
        <QueuedMessages
          items={held}
          queuedLine={t(turnOpen ? 'transcript.sendsAfter' : 'transcript.onHold')}
          readOnly
          rises={false}
          pins={false}
          {...calls}
        />
      )}
      {queued.length > 0 && <QueuedMessages pins={false} items={queued} {...calls} />}
    </>
  );
}
