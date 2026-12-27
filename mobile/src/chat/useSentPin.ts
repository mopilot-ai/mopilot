// Where the chat goes for a message you send: to the top when its reply comes next; under a reply that still runs the chat follows the end, so the message stays in sight, and it goes to the top once the computer sends it.
import { useLayoutEffect, useRef } from 'react';
import { matched, type RowLike, type Sent, type Waiting } from '../presentation/sentMessages';

/** The chat's scroll, as far as a sent message moves it. */
export type SentPage = {
  /** To the top, asked at the tap, before the message is among the rows. */
  pin: (mark: string, text?: string) => void;
  /** To the top once its row is drawn. A page whose scroll learns a message's place only from the tap on has none: it goes on following its end. */
  pinRow?: (mark: string) => void;
  /** To the end, following again. */
  jump: () => void;
  /** The reader does not go with the end: they read elsewhere, or a message is pinned. */
  left: () => boolean;
  /** The last pin still stands: the reader has not moved the list since (a tap on a row leaves it). */
  holdsPin: () => boolean;
};

/**
 * `running`: a turn runs (or waits for an answer), so what is sent now stands under a reply that still grows. `sent`, `rows` and `held`: the sends of this
 * screen with the computer's queue ids, the chat's rows, and what the computer keeps for later. `queued`: the phone's outbox for this chat. Returns what a send calls.
 */
export function useSentPin(page: SentPage, running: boolean, sent: Sent[], rows: RowLike[], held: { id: string }[], queued: Waiting[]) {
  const newest = useRef<{ id: string; mark: string; waits: boolean } | null>(null);
  useLayoutEffect(() => {
    const now = newest.current;
    const at = now ? sent.findIndex((send) => send.id === now.id) : -1;
    if (!now || at < 0) return;
    if (matched(sent, rows, queued)[at] !== undefined) {
      newest.current = null;
      // its own reply comes next, under it; a reader who went elsewhere meanwhile stays there
      if (now.waits && !page.left()) page.pinRow?.(now.mark);
    } else if (!now.waits && held.some((item) => item.id === sent[at].remoteId)) {
      // a turn ran that the phone had not heard of: the message waits under its reply after all
      now.waits = true;
      if (page.holdsPin()) page.jump();
    }
  });
  return (id: string, mark: string, text?: string) => {
    newest.current = { id, mark, waits: running };
    if (running) page.jump();
    else page.pin(mark, text);
  };
}
