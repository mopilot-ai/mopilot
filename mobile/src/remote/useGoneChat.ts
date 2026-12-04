// A chat the computer said it does not have is not gone for good (a Mac still starting answers so): the follow feed keeps asking, and a sign that it exists, a message of it the computer takes or its row appearing or changing in the chat list, asks at once.
import { useEffect, useRef } from 'react';
import type { QueuedSend } from '../outbox';
import { isGone } from './useChatRows';

/** What a sign that the chat exists takes back: a line that says it does not. */
export const unlessGone = (message: string | null) => (isGone(message) ? null : message);

type Seen = { chatId: string; sending: string[]; listed: string | undefined; sign: boolean; owed: boolean };

/**
 * True while what the page says is that the chat does not exist. `recheck` runs once for each sign, also for one that came
 * before that answer did; a chat that really is gone answers as before.
 */
export function useGoneChat(o: {
  chatId: string;
  /** What the page says went wrong. */
  message: string | null;
  /** The chat's messages the computer has not accepted yet: one that leaves while it is being sent was taken (a cancel cannot reach it then). */
  queued: readonly Pick<QueuedSend, 'id' | 'status'>[];
  /** The chat's row in the computer's list, as text; absent while the list does not name it. */
  listed?: string;
  recheck: () => void;
  /** The page said the chat was gone, and now shows its rows without saying so. */
  returned: () => void;
  /** The chat's rows are on screen. */
  loaded: boolean;
}): boolean {
  const gone = isGone(o.message);
  const seen = useRef<Seen | null>(null);
  const now = useRef(o);
  now.current = o;
  const messages = JSON.stringify(o.queued.map((item) => [item.id, item.status]));
  useEffect(() => {
    void messages; // a message moved on
    void o.listed; // or the chat's row did
    void o.chatId;
    const { chatId, queued, listed, recheck } = now.current;
    const was = seen.current?.chatId === chatId ? seen.current : null;
    const taken = !!was?.sending.some((id) => !queued.some((item) => item.id === id));
    const named = !!was && listed !== undefined && listed !== was.listed;
    const sign = taken || named || !!was?.sign;
    const sending = queued.filter((item) => item.status === 'sending').map((item) => item.id);
    // a sign is spent on the chat being gone; one that came while the first read was out is kept for its answer, and none outlives
    // a read that showed the chat: it says nothing of a chat removed after
    // what a return owes is kept through whatever else the page says before the rows are there
    const owed = gone || !!was?.owed;
    const back = owed && !gone && o.loaded;
    seen.current = { chatId, sending, listed, sign: sign && !gone && !o.loaded, owed: owed && !back };
    if (sign && gone) recheck();
    if (back) now.current.returned();
  }, [o.chatId, messages, o.listed, o.loaded, gone]);
  return gone;
}
