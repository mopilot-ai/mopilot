// Sending the queue's messages now: one row's Send said as a toast when it didn't simply go, the empty composer's send key, and "Send all".
import { userError } from '../../lib/ignored';
import { toast } from '../../store/core';
import { sendAllQueued, sendQueuedNow } from '../../store/send';
import type { QueuedMessage } from '../../store/session/sessionState';
import { joinRun } from '../../../shared/queueJoin.mjs';

type SendResult = Awaited<ReturnType<typeof sendQueuedNow>> | Awaited<ReturnType<typeof sendAllQueued>>;

/** What a "send now" of queued messages says when it did not simply go out; `what` is the thing sent, as the toast names it. */
export function reportQueuedSend(result: SendResult, what: 'message' | 'messages' = 'message') {
  const one = what === 'message';
  if (result.status === 'missing') toast('This message is no longer in the queue.', 'error');
  else if (result.status === 'queued' && result.waitingFor === 'compaction')
    toast(
      one ? 'Message queued. It will send after compaction finishes.' : 'Messages joined. They will send after compaction finishes.',
      'info',
    );
  else if (result.status === 'queued' && result.waitingFor === 'compactionRetry')
    toast(
      one ? 'Message kept in the queue. Retry when you’re ready.' : 'Messages joined and kept in the queue. Retry when you’re ready.',
      'info',
    );
  else if (result.status === 'queued' && result.waitingFor === 'host')
    toast(`The host is not reachable yet. ${one ? 'This message' : 'These messages'} will send when it is.`, 'info');
  else if (result.status === 'queued')
    toast(
      result.error
        ? `${one ? 'Message' : 'Messages'} kept in queue: ${userError(result.error)}`
        : `${one ? 'Message' : 'Messages'} moved to the front of the queue. ${one ? 'It' : 'They'} will send after the current turn.`,
      result.error ? 'error' : 'info',
    );
  else if (result.status === 'failed')
    toast(`Could not send queued ${what}: ${userError(result.error, { fallback: 'The harness did not accept the message.' })}`, 'error');
}

/** A queued row Send can act on: not one the Host refused or already holds, one waiting for a sign-in, or one whose receipt is awaited. */
export const canSendNow = (q: QueuedMessage) =>
  !q.pendingStart && !q.steered && q.waitingFor !== 'hostRefused' && q.waitingFor !== 'hostQueued' && q.waitingFor !== 'orgSignin';

/** How many of the chat's queued messages "Send all" would join (fewer than two: it is not offered). */
export const joinCount = (queue: QueuedMessage[]) => joinRun(queue).length;

/** Chats with a send under way: a second press while one is in flight is the same press. */
const sending = new Set<string>();

/** Whether the chat has a queued message the empty composer's send key would send now; `holds`: the box has attachments, so the key sends those. */
export const queuedSendable = (threadId: string | null, queue: QueuedMessage[], holds = false) =>
  !!threadId && !holds && queue.some(canSendNow);

/** A second press within this many ms of this composer's own send is the same press, never a send of the queue. */
const SEND_SETTLE_MS = 1000;

/**
 * The send key pressed on an empty composer. True when it was taken: with a queued message waiting it sends the first one
 * now, unless the key is held (`repeat`) or this composer sent something a moment ago (`lastSendAt`), when it does nothing,
 * so a double press never steers the message it just queued. False: nothing waits, the key does what it always did.
 */
export function pressSendQueued(
  threadId: string | null,
  queue: QueuedMessage[],
  event: { repeat: boolean },
  lastSendAt: number,
  now = Date.now(),
): boolean {
  if (!queuedSendable(threadId, queue)) return false;
  if (!event.repeat && now - lastSendAt >= SEND_SETTLE_MS) sendFirstQueued(threadId, queue);
  return true;
}

/**
 * The empty composer's send key: sends the chat's first sendable queued message now, as its row's Send does (a steer where
 * the agent takes one). False when nothing was sent (none waiting, or a send is under way); anything main answers that
 * is not a plain send is said as a toast.
 */
export function sendFirstQueued(threadId: string | null, queue: QueuedMessage[]): boolean {
  const q = queue.find(canSendNow);
  if (!threadId || !q || sending.has(threadId)) return false;
  sending.add(threadId);
  sendQueuedNow(threadId, q.id)
    .then((result) => reportQueuedSend(result))
    .catch((error: unknown) => toast(`Could not send queued message: ${userError(error)}`, 'error'))
    .finally(() => sending.delete(threadId));
  return true;
}

/** "Send all": main joins the chat's queued messages into one and sends it. A press while a send is under way does nothing. */
export async function sendAllNow(threadId: string): Promise<void> {
  if (sending.has(threadId)) return;
  sending.add(threadId);
  try {
    const result = await sendAllQueued(threadId);
    if (result.status === 'nothing') toast('Nothing left to join.', 'info');
    else reportQueuedSend(result, 'messages');
  } catch (error) {
    toast(`Could not send queued messages: ${userError(error)}`, 'error');
  } finally {
    sending.delete(threadId);
  }
}
