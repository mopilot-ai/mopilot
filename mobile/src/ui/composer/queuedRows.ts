// Turns the phone's outbox entries into the rows the "Up next" list draws: the words or a count, the status line, and which of Retry, Edit and Remove each one offers (plan R6, queued editor).
import { isUnconfirmed, type QueuedSend } from '../../outbox';
import { copy } from './copy';
import type { QueuedRow } from './QueuedEditor';

/** What the list is allowed to do with the messages, as its caller sets it. */
export type QueuedRowOptions = {
  /** What a waiting message says it waits for. */
  queuedLine: string;
  /** Present where a waiting message can be rewritten in place. */
  canEdit: boolean;
  /** Edit as the Mac's queue has it: the message leaves the queue and goes back to the composer. */
  takeBack?: boolean;
  canTakeBack?: (id: string) => boolean;
  /** What one waiting message says it waits for, where it differs from the rest (the machine is away, a sign-in). */
  lineOf?: (id: string) => string | undefined;
  readOnly: boolean;
  picturesFor?: (id: string) => string[] | undefined;
};

/** The quiet line under a message that has not gone out. */
export const queuedStatusLine = (item: QueuedSend, queuedLine: string): string =>
  item.status === 'queued'
    ? queuedLine
    : item.status === 'sending'
      ? copy('composer.queued.sending')
      : copy(isUnconfirmed(item) ? 'composer.queued.notConfirmed' : 'composer.queued.notSent', { reason: item.error ?? '' });

/** What a message without words shows in place of its text. */
const countLine = (item: QueuedSend, previews: number): string => {
  if (!previews && item.images)
    return copy(item.images === 1 ? 'composer.queued.picture_one' : 'composer.queued.picture_other', { count: item.images });
  const files = item.attachments.length;
  return copy(files === 1 ? 'composer.queued.attachments_one' : 'composer.queued.attachments_other', { count: files });
};

export function queuedRows(items: QueuedSend[], o: QueuedRowOptions): QueuedRow[] {
  return items.map((item) => {
    const pictures = o.picturesFor?.(item.id) ?? item.pictures ?? [];
    const previews = pictures.length;
    // a message in flight cannot be changed, and a read-only list changes none
    const open = item.status !== 'sending' && !o.readOnly;
    // a message that has been in flight may already be at the computer, so its words are never rewritten
    const inline = open && o.canEdit && item.status === 'queued' && !item.attempted;
    const back = open && !!o.takeBack && item.status === 'queued' && (o.canTakeBack?.(item.id) ?? true);
    return {
      id: item.id,
      text: item.text,
      line: item.text.trim() ? item.text : countLine(item, previews),
      pictures,
      images: previews ? 0 : (item.images ?? 0),
      attachments: item.attachments.length,
      state: item.status,
      statusLine: queuedStatusLine(item, o.lineOf?.(item.id) ?? o.queuedLine),
      edit: inline ? 'inline' : back ? 'takeBack' : null,
      retry: open && item.status === 'failed' && !item.final,
      remove: open,
    };
  });
}
