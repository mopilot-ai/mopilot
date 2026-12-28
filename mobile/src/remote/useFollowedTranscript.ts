// Owns a chat follow subscription and preserves its last transcript across transport changes for the same chat owner.
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { MobileRuntime } from '../contracts';
import type { Thread } from '../presentation/thread';
import type { ThreadStore } from './threadStore';
import { markChat, markSendEvent } from '../launchTrace';
import { createFollowFeed } from '../presentation/followFeed';
import { watchFor } from '../presentation/liveWatchDevice';
import { COMPUTER_CHANGED, FOLLOW_ROWS, followRequest, holdFollow } from '../presentation/follow';
import type { PagedChatCache } from './pageCache';
import type { useEarlier } from './useEarlier';
import { forgetIfGone, isGone } from './useChatRows';
import { unlessGone } from './useGoneChat';
import { useReconnecting } from './useReconnecting';
import { useRelinked } from './relinked';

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
  store,
}: {
  /** where the accepted thread is kept: a streamed delta writes it here and redraws only what reads it */
  store: ThreadStore<unknown>;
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
  const threadRef = useRef<{ owner: string; value: Thread } | null>(null);
  const { lost, connected, failed } = useReconnecting();
  const [refresh, setRefresh] = useState<() => void>(() => () => undefined);
  const onScreen = useRef(0);
  useEffect(() => {
    // the same chat over another connection keeps what is being answered in it (a plan put away stays away, a field being typed in stays the same field)
    if (threadRef.current?.owner !== transcriptOwner) {
      threadRef.current = null;
      resetCards.current();
    }
    store.set(store.get()?.owner === transcriptOwner ? store.get() : null);
    setError(null);
    connected();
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
      read: (have) => {
        markChat('follow-sent');
        if (!current()) return Promise.reject(new Error(COMPUTER_CHANGED));
        return followRequest(runtime, chatId, 'chat.follow', Math.max(FOLLOW_ROWS, onScreen.current), have).then(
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
          const previous = threadRef.current?.owner === transcriptOwner ? threadRef.current.value : null;
          // only an answered read takes back why one failed, and an action's line saying there is no such chat: what comes live goes over rows that may lack some
          if (reread || !previous || !followed) connected(), earlier.reread(previous, value), setError(unlessGone);
          followed = true;
          threadRef.current = { owner: transcriptOwner, value };
          store.set({ owner: transcriptOwner, value, link });
        },
        // a chat read before keeps its rows; the first read that fails says why, unless only the connection is down
        failed: (message, quiet) => {
          if (!current()) return;
          failed(message, quiet, () => {
            forgetIfGone(message, rowKeys.current.historyKey, rowKeys.current.rowCache);
            if (isGone(message)) {
              threadRef.current = null;
              store.set(null);
              earlier.reset();
            }
          });
        },
      },
    });
    setRefresh(() => feed.refresh);
    const letGo = holdFollow(runtime, chatId);
    feed.start();
    setSentOn(link);
    return () => {
      feed.stop();
      letGo();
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
    store,
  ]);

  useRelinked(runtime, refresh);
  /** The person's Retry: the reason goes at once, so the tap is seen, and comes back if this read fails too. */
  const retry = useCallback(() => {
    connected();
    refresh();
  }, [connected, refresh]);

  return { transcriptOwner, link, followSent: !offline && sentOn === link, lost, refresh, retry, onScreen };
}
