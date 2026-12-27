// "Send and go to the next chat" / "Send and start a new chat": the composer sends as it does for Enter, and only once the message went out tells the window where to go on.
import type { RefObject } from 'react';
import { SENT_GO } from '../../session/sentGo';
import { useComposerCommand } from './useComposerCommand';

export function useSendAndGo(anchor: RefObject<HTMLElement | null>, threadId: string | null, send: (o: { onSent: () => void }) => void) {
  useComposerCommand('send-and-go', anchor, (detail) => {
    const { to } = detail as { to: 'next' | 'new' };
    send({ onSent: () => window.dispatchEvent(new CustomEvent(SENT_GO, { detail: { from: threadId, to } })) });
  });
}
