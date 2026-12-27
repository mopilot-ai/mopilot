// Which mark id each bubble of one sent message carries, so the native surface can pin the row through the outbox bubble, the pending copy and the computer's record.
import { matched, type RowLike, type Sent, type Waiting } from '../presentation/sentMessages';

type Send = Pick<Sent, 'id' | 'nativeId' | 'base'>;

const named = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

/**
 * The one id of a send, for the outbox bubble, the pending copy, the record and the pin: the computer's message id when it has one (`identity` when the
 * send was just made, else what the send holds), else the send's own id.
 */
export const markOfSend = (send: Send, identity?: unknown) => named(identity) ?? send.nativeId ?? send.id ?? `sent:${send.base}`;

/** The id a pin asks for after a send. */
export const pinIdOf = (id: string, identity?: unknown) => markOfSend({ id, base: 0 }, identity);

/**
 * One per chat screen. `update` is told each render's sends and rows (a render that has the record first still has the send, so the link is seen
 * once and then kept: the record keeps its mark after the send is settled, or the pin would lose its row).
 */
export function createMarks() {
  let pending = new Map<string, string>();
  const records = new Map<string, string>();
  let queued = new Map<string, string>();
  let latest: string | undefined;
  // a send's id by the computer's message id, for sends whose own record does not hold it (a text-only send keeps no `nativeId`)
  const identities = new Map<string, string>();
  return {
    /** A message was sent from this screen; returns the id its bubbles and the pin carry. */
    sent(id: string, identity?: unknown) {
      const mark = pinIdOf(id, identity);
      if (mark !== id) identities.set(id, mark);
      latest = mark;
      return mark;
    },
    /** `outbox`: what the phone still holds for this chat. */
    update(sent: Sent[], rows: RowLike[], outbox: Waiting[]) {
      pending = new Map(sent.map((send) => [`sent:${send.id ?? send.base}`, markOfSend(send, send.id && identities.get(send.id))]));
      queued = new Map(
        sent.flatMap((send) => (send.remoteId ? [[send.remoteId, markOfSend(send, send.id && identities.get(send.id))]] : [])),
      );
      const keys = matched(sent, rows, outbox);
      sent.forEach((send, index) => {
        const key = keys[index];
        if (key !== undefined) records.set(key, markOfSend(send, send.id && identities.get(send.id)));
      });
    },
    /** A bubble of the phone's outbox. */
    outbox: (item: { id: string; nativeId?: string }) =>
      markOfSend({ id: item.id, nativeId: item.nativeId, base: 0 }, identities.get(item.id)),
    /** The bubble of a message the computer keeps in its queue while a turn runs. */
    queued: (item: { id: string }) => queued.get(item.id) ?? item.id,
    /** The pending copy drawn as a row with this key. */
    pending: (key: string) => pending.get(key) ?? key,
    /**
     * The computer's record of your newest message. With no link and no computer message id it is "the last row of yours", and only when
     * no other bubble of the newest send is in sight (`alone`), so an older record never takes a newer send's mark.
     */
    record: (row: { key: string; clientId?: string }, alone: boolean) =>
      records.get(row.key) ?? row.clientId ?? (alone ? latest : undefined),
  };
}

export type Marks = ReturnType<typeof createMarks>;
