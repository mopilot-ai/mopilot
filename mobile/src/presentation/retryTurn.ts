// The turn's "Try again": the chat's last message goes once more as a new send, shown as sent at once; a send that goes takes back the page's error line, one that is refused puts its words there.
import type { Dispatch, SetStateAction } from 'react';
import type { MobileRuntime } from '../contracts';
import { withSent, type RowLike, type Sent } from './sentMessages';
import { explain } from '../remote/client';

/**
 * @param o.runtime the phone's runtime @param o.chatId the chat @param o.text the message to send again @param o.words what its bubble says, where the message carries more
 * @param o.setSent the page's sends not yet recorded @param o.rows what the page shows now (read when the send happens)
 * @param o.held the messages the Mac already holds, so the new one is told apart @param o.pin keeps the new message in view (told the send's id)
 * @param o.setError the page's one error line
 */
export function retryTurn(o: {
  runtime: Pick<MobileRuntime, 'send'>;
  chatId: string;
  text: string;
  words?: string;
  setSent: Dispatch<SetStateAction<Sent[]>>;
  rows: () => RowLike[];
  held: { id: string }[];
  pin: (id: string) => void;
  setError: Dispatch<SetStateAction<string | null>>;
}) {
  return () => {
    try {
      const id = o.runtime.send(o.chatId, o.text, [], []);
      o.setSent((old) =>
        withSent(
          old,
          o.rows(),
          o.words ?? o.text,
          id,
          o.held.map((h) => h.id),
        ),
      );
      o.pin(id);
      o.setError(null);
    } catch (e: unknown) {
      o.setError(explain(e));
    }
  };
}
