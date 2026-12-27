// The pages over the chat list and over a chat (Changes, Terminal, Scheduled, the quick review): they belong to one computer, stay open while it is only away, and close when it is gone for good or another one is chosen.
import { useCallback, useEffect, useState } from 'react';
import type { MobileRuntime } from './contracts';

export function useOpenPages(o: {
  runtime: MobileRuntime;
  /** The computer the pages are about: the one chosen, or the last one. */
  computer: string | null;
  /** It is there, or it is waited for. */
  kept: boolean;
  chat: string | null;
  clearChat: () => void;
}) {
  const { runtime, computer, kept, chat, clearChat } = o;
  const [reviewing, setReviewing] = useState(false);
  const [mirror, setMirror] = useState<'terminal' | null>(null);
  const [scheduled, setScheduled] = useState(false);
  const [reviewId, setReviewId] = useState<string | null>(null); // the waiting chat whose requests are being answered in the quick review
  const [of, setOf] = useState(computer);
  const close = useCallback(() => {
    clearChat();
    setReviewing(false);
    setMirror(null);
    setScheduled(false);
    setReviewId(null);
  }, [clearChat]);
  // while drawing, not after: a notification's tap that brought this computer in opens its chat right after, and that one stays
  if (of !== computer) {
    setOf(computer);
    if (of !== null) close();
  }
  useEffect(() => {
    if (!kept) close();
  }, [kept, close]);
  /** A person asks for the computer while it is away: it is tried at once. Whether it worked shows by itself. */
  const reach = useCallback(() => (computer ? runtime.connect(computer).catch(() => undefined) : Promise.resolve()), [runtime, computer]);
  useEffect(() => {
    if (chat && runtime.snapshot().phase === 'offline') void reach();
  }, [chat, runtime, reach]);
  return { reviewing, setReviewing, mirror, setMirror, scheduled, setScheduled, reviewId, setReviewId, reach };
}
