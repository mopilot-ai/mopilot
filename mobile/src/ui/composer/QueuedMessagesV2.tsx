// The chat's waiting messages in the rebuilt look: today's QueuedMessages props and behaviour (pin reporting, rise-in, take back, read-only, pictures) on the "Up next" cards (plan R6).
import { useRef, useLayoutEffect } from 'react';
import { authoredCardOf, authoredTitle } from '../../components/AuthoredCard';
import { useTranslation } from '../i18n';
import type { LayoutChangeEvent } from 'react-native';
import { MessageImages } from '../../components/MessageImages';
import { RiseIn } from '../../components/RiseIn';
import { QUEUED_LINE } from '../../macLink';
import type { QueuedSend } from '../../outbox';
import { useSentReport } from '../../remote/sentPlace';
import { QueuedEditor } from './QueuedEditor';
import { queuedRows } from './queuedRows';

/** What the chat, Momo and the computers page pass the list. */
export type QueuedMessagesProps = {
  items: QueuedSend[];
  picturesFor?: (id: string) => string[] | undefined;
  cancel: (id: string) => void;
  retry: (id: string) => void;
  /** A harness move is not confirmed, so a retry must not go to the previous agent. */
  retryBlocked?: boolean;
  /** Rewrites a waiting message; absent where editing is not offered. */
  edit?: (id: string, text: string) => boolean;
  /** What a waiting message says it waits for (the Mac's queue says "next", not "reconnects"). */
  queuedLine?: string;
  /** Edit as the Mac's queue has it: the message leaves the queue and its words go back to the composer. */
  takeBack?: (id: string) => void;
  /** Whether that one message can come back (not one with files, which the composer cannot take back). */
  canTakeBack?: (id: string) => boolean;
  /** What one waiting message says it waits for, where it differs from the rest (the machine is away, a sign-in). */
  lineOf?: (id: string) => string | undefined;
  /** Shown only: the messages cannot be changed from here (MoMo's queue has no phone call to take one back). */
  readOnly?: boolean;
  /** False for a copy of the outbox drawn on another page, which has no ghost over it. */
  rises?: boolean;
  /** The newest message tells the chat's pin where it sits (not where the chat knows its own baseline, as MoMo's). */
  pins?: boolean;
};

export function QueuedMessagesV2({
  items,
  cancel,
  retry,
  retryBlocked = false,
  edit,
  queuedLine = QUEUED_LINE,
  takeBack,
  canTakeBack,
  lineOf,
  picturesFor,
  readOnly = false,
  rises = true,
  pins = true,
}: QueuedMessagesProps) {
  const { t } = useTranslation();
  // a held message MoPilot wrote (a routine's report) reads as its one-line title, never the model's instruction
  const titled = (item: QueuedSend) => {
    const card = authoredCardOf(item.text);
    return card ? authoredTitle(card, t) : null;
  };
  // where the newest card sits in the list's content (the list's own place plus the card's place in it), for the pin
  const sent = useSentReport();
  // no bubble left: what it said is not to be told again
  useLayoutEffect(() => {
    if (!items.length) sent.drop();
  });
  const place = useRef<{ root: number | null; box: number; item: number | null }>({ root: null, box: 0, item: null });
  const report = () => {
    const { root, box, item } = place.current;
    if (pins && root !== null && item !== null) sent.say(root + box + item);
  };
  if (!items.length) {
    // not drawn: where it was is no longer where the next message will be
    place.current = { root: null, box: 0, item: null };
  }
  // only what is read is the title: the words kept for editing and sending stay the message's own
  const rows = queuedRows(items, { queuedLine, canEdit: !!edit, takeBack: !!takeBack, canTakeBack, lineOf, readOnly, picturesFor }).map(
    (row, index) => ({ ...row, retry: row.retry && !retryBlocked, line: titled(items[index]) ?? row.line }),
  );
  return (
    <QueuedEditor
      rows={rows}
      onLayout={(event: LayoutChangeEvent) => {
        place.current.root = event.nativeEvent.layout.y;
        report();
      }}
      onBoxLayout={(y) => {
        place.current.box = y;
        report();
      }}
      onEdit={(id) => takeBack?.(id)}
      // a row is only editable in place when `edit` is there
      onSave={(id, text) => edit!(id, text)}
      onCancel={() => undefined}
      onRemove={cancel}
      onRetry={(id) => {
        if (!retryBlocked) retry(id);
      }}
      media={(row) => (row.pictures.length ? <MessageImages local={row.pictures} count={row.pictures.length} /> : null)}
      frame={({ last, children }) => (
        <RiseIn
          rises={rises}
          onLayout={
            last
              ? (event) => {
                  place.current.item = event.nativeEvent.layout.y;
                  report();
                }
              : undefined
          }
        >
          {children}
        </RiseIn>
      )}
    />
  );
}
