// Owns a chat follow subscription and preserves its last transcript across transport changes for the same chat owner.
import { useEffect, useMemo, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { MobileRuntime } from '../contracts';
import type { Thread } from '../presentation/thread';
import { markChat, markSendEvent } from '../launchTrace';
import { createFollowFeed } from '../presentation/followFeed';
import { watchFor } from '../presentation/liveWatchDevice';
import { COMPUTER_CHANGED, FOLLOW_ROWS, followRequest } from '../presentation/follow';
import type { PagedChatCache } from './pageCache';
import type { useEarlier } from './useEarlier';
import { forgetIfGone, isGone } from './useChatRows';
import { unlessGone } from './useGoneChat';
import { useReconnecting } from './useReconnecting';

export function useFollowedTranscript({
  base,
  runtime,
  chatId,
  offline,
  historyKey,
  rowCache,
  earlier,
  resetCards,
  setError,
}: {
  base: MobileRuntime;
  runtime: MobileRuntime;
  chatId: string;
  offline: boolean;
  historyKey?: string;
  rowCache?: PagedChatCache | null;
  earlier: Pick<ReturnType<typeof useEarlier>, 'reread' | 'reset'>;
  resetCards: RefObject<() => void>;
  setError: Dispatch<SetStateAction<string | null>>;
}) {
  const rowKeys = useRef({ historyKey, rowCache });
  rowKeys.current = { historyKey, rowCache };
  const { user, selectedPair } = base.snapshot();
  const { selectedPair: transportPair, generation } = runtime.snapshot();
  const transcriptOwner = historyKey ?? JSON.stringify([user?.id, selectedPair, chatId]);
  const link = useMemo(
    () => ({ runtime, transportPair, generation, offline, transcriptOwner }),
    [runtime, transportPair, generation, offline, transcriptOwner],
  );
  const [sentOn, setSentOn] = useState<typeof link | null>(null);
  const [accepted, setAccepted] = useState<{ owner: string; value: Thread; link: typeof link } | null>(null);
  const own = accepted?.owner === transcriptOwner ? accepted : null;
  const thread = !offline && own?.link === link ? own.value : null;
  const viewThread = own?.value ?? null;
  const threadRef = useRef<{ owner: string; value: Thread } | null>(null);
  const { lost, reconnecting, connected, failed } = useReconnecting();
  const [refresh, setRefresh] = useState<() => void>(() => () => undefined);
  const onScreen = useRef(0);
  useEffect(() => {
    if (threadRef.current?.owner !== transcriptOwner) threadRef.current = null;
    setAccepted((old) => (old?.owner === transcriptOwner ? old : null));
    setError(null);
    connected();
    resetCards.current();
    // while the computer is away nothing is followed; it is read again from the start when the computer is back
    if (offline) return;
    const current = () => {
      const now = runtime.snapshot();
      return now.generation === generation && now.selectedPair === transportPair;
    };
    markChat('open');
    let followed = false;
    const feed = createFollowFeed({
      held: () => (threadRef.current?.owner === transcriptOwner ? threadRef.current.value : null),
      // a read again covers the rows on screen, so what was paged back above the first snapshot is part of it
      read: () => {
        markChat('follow-sent');
        if (!current()) return Promise.reject(new Error(COMPUTER_CHANGED));
        return followRequest(runtime, chatId, 'chat.follow', Math.max(FOLLOW_ROWS, onScreen.current)).then(
          (answer) => (markChat('follow-answered'), answer),
        );
      },
      watch: watchFor(runtime, chatId), // the net under the live events (liveWatch.ts)
      subscribe: (handle) =>
        runtime.onEvent((event) => {
          if (!current() || event.chatId !== chatId) return;
          markSendEvent(event, { pairId: runtime.snapshot().selectedPair, chatId });
          handle(event);
        }),
      on: {
        thread: (value, reread) => {
          if (!current()) return;
          markChat('rows-shown');
          connected();
          // a read that answered also takes back an action's line saying there is no such chat
          const previous = threadRef.current?.owner === transcriptOwner ? threadRef.current.value : null;
          if (reread || !previous || !followed) earlier.reread(previous, value), setError(unlessGone);
          followed = true;
          threadRef.current = { owner: transcriptOwner, value };
          setAccepted({ owner: transcriptOwner, value, link });
        },
        // a chat read before keeps its rows; the first read that fails says why, unless only the connection is down
        failed: (message, quiet) => {
          if (!current()) return;
          failed(message, quiet, () => {
            forgetIfGone(message, rowKeys.current.historyKey, rowKeys.current.rowCache);
            if (isGone(message)) {
              threadRef.current = null;
              setAccepted(null);
              earlier.reset();
            }
          });
        },
      },
    });
    setRefresh(() => feed.refresh);
    feed.start();
    setSentOn(link);
    return () => {
      feed.stop();
      if (!current()) return;
      void followRequest(runtime, chatId, 'chat.unfollow').catch(() => {
        /* Cleanup is best effort after the view is retired. */
      });
    };
  }, [
    runtime,
    chatId,
    transcriptOwner,
    transportPair,
    generation,
    resetCards,
    setError,
    earlier.reread,
    earlier.reset,
    offline,
    connected,
    failed,
    link,
  ]);

  return { transcriptOwner, thread, viewThread, followSent: !offline && sentOn === link, lost, reconnecting, refresh, onScreen };
}
