// Follows the message that carries a held agent move through the outbox, and says when it is no longer on its way.
import { useEffect, useRef } from 'react';
import type { QueuedSend } from '../outbox';

/**
 * Whether a send still in the outbox has stopped being "in flight": it was refused, or it waits for the computer (after it was seen sending, or
 * while the computer is away: a fresh send is queued for an instant before it is sending).
 */
export function movingOver(item: Pick<QueuedSend, 'status'>, seenSending: boolean, away: boolean): boolean {
  if (item.status === 'failed') return true;
  return item.status === 'queued' && (seenSending || away);
}

/** What the chat's controls know of a held move, and the pill's mark. */
export type MovingPill = {
  controls?: { switching?: boolean } | null;
  markMoving: () => void;
  clearMoving: () => void;
  settleMoving: () => void;
};

/**
 * The returned call takes the id of a message just sent: while the chat holds a move, that message carries it, so the pill is marked and the
 * send followed until it leaves the outbox. Waiting or refused (`movingOver`) takes the mark back; leaving (sent or cancelled) has the
 * controls read again, since the ones shown are from before the Mac acted on the message.
 */
export function useMovingSend(queued: QueuedSend[], away: boolean, pill: MovingPill) {
  const followed = useRef<{ id: string; listed: boolean; sending: boolean; hushed: boolean } | null>(null);
  const clear = pill.clearMoving;
  const settle = pill.settleMoving;
  useEffect(() => {
    const send = followed.current;
    if (!send) return;
    const item = queued.find((q) => q.id === send.id);
    if (!item) {
      if (!send.listed) return; // not in the outbox yet
      followed.current = null;
      settle();
      return;
    }
    send.listed = true;
    if (item.status === 'sending') send.sending = true;
    if (!send.hushed && movingOver(item, send.sending, away)) {
      send.hushed = true;
      clear();
    }
  }, [queued, away, clear, settle]);
  return (sendId: string) => {
    if (!pill.controls?.switching) return;
    pill.markMoving();
    followed.current = { id: sendId, listed: false, sending: false, hushed: false };
  };
}
