// Keeps several screens of rows mounted above the reader: one page at a time, after the chat has appeared and while the list is at rest.
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { createPageView } from './pageView';
import { afterTransition } from '../transition';

/**
 * Screens of rows kept above the reader. Nothing joins above a list that moves (useGestureQueue), so this is how far a reader who flings right after opening a chat travels
 * before the list ends under them. A page past FAR_SCREENS (pageView) is an empty View of its measured height by then, so the far ones cost no pictures of text.
 */
export const RUNWAY_SCREENS = 6;
/** One page at a time: the next waits this long (ms), so that two pages are never mounted in one frame. */
export const STEP_MS = 40;

type Scroll = { nativeEvent?: { contentOffset?: { y?: number }; layoutMeasurement?: { height?: number } } };

/**
 * `hidden`: blocks held and not mounted. `grow` mounts the next page when the reader rests and calls `done` once it has (it may wait for a finger to lift); `allowed` is false while
 * the list cannot take rows above the reader (a sent message is pinned). The scroll handler it returns is called by the list's own, and `view` is what the pages read.
 */
export function useRunway({
  chatId,
  hidden,
  allowed,
  grow,
}: {
  chatId: string;
  hidden: number;
  allowed: boolean;
  grow: (done: () => void) => void;
}) {
  const view = useMemo(createPageView, []);
  const now = useRef({ hidden, allowed, grow, appeared: false, asked: false });
  Object.assign(now.current, { hidden, allowed, grow });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // whether the reader has fewer screens mounted above them than they should
  const short = useCallback(() => {
    const s = now.current;
    const here = view.get();
    if (s.asked || !s.appeared || !s.allowed || s.hidden <= 0 || here.height <= 0) return false;
    return here.y < RUNWAY_SCREENS * here.height;
  }, [view]);
  const look = useCallback(() => {
    if (timer.current || !short()) return;
    timer.current = setTimeout(() => {
      timer.current = undefined;
      // the reader may have moved on during the step
      if (!short()) return;
      const s = now.current;
      s.asked = true;
      s.grow(() => {
        s.asked = false;
        look();
      });
    }, STEP_MS);
  }, [short]);
  // the push has ended: nothing is mounted for the runway while the screen slides in
  useEffect(() => {
    void chatId; // another chat starts the runway again
    const s = now.current;
    Object.assign(s, { appeared: false, asked: false });
    const stop = afterTransition(() => {
      s.appeared = true;
      look();
    });
    return () => {
      stop();
      clearTimeout(timer.current);
      timer.current = undefined;
    };
  }, [chatId, look]);
  // a page mounted, or rows joined, or a send let go of the list
  useEffect(() => {
    void hidden;
    void allowed;
    look();
  }, [hidden, allowed, look]);
  const onScroll = useCallback(
    (event: Scroll) => {
      const y = event.nativeEvent?.contentOffset?.y;
      const height = event.nativeEvent?.layoutMeasurement?.height;
      if (y === undefined || !height) return;
      view.set(y, height);
      look();
    },
    [view, look],
  );
  return { view, onScroll };
}
