// The computer is back after the phone may have missed something: what a screen shows is read again, in place. Two kinds: a gap nobody was told of, and any at all.
import { useEffect, useRef } from 'react';
import type { MobileRuntime } from '../contracts';
import { ensureFollowed } from '../presentation/follow';

type Watched = Pick<MobileRuntime, 'snapshot'> & Partial<Pick<MobileRuntime, 'subscribe'>>;

/** What was read again without success is read again after these waits (ms); after the last one the screen keeps what it has. */
export const READ_AGAIN_MS = [2000, 4000, 8000];

function watch(runtime: Watched, again: () => void, quiet: boolean): () => void {
  let { relinks, phase } = runtime.snapshot();
  const off = runtime.subscribe?.(() => {
    const next = runtime.snapshot();
    const was = phase;
    phase = next.phase;
    // a return counts once the screens are told of it
    if (phase !== 'online' || next.relinks === relinks) return;
    relinks = next.relinks;
    if (!quiet || was === 'online') again();
  });
  return () => off?.();
}

/** Calls `again` after a gap nobody was told of. For what starts over by itself when the end of an outage is told: that one is left out. */
export const onRelinked = (runtime: Watched, again: () => void) => watch(runtime, again, true);
/** Calls `again` each time the computer is back, told or not: for a page that stays open while its computer is away. */
export const onReturned = (runtime: Watched, again: () => void) => watch(runtime, again, false);

function useBack(on: typeof onRelinked, runtime: Watched, again: () => void) {
  const run = useRef(again);
  run.current = again;
  useEffect(() => on(runtime, () => run.current()), [on, runtime]);
}
export const useRelinked = (runtime: Watched, again: () => void) => useBack(onRelinked, runtime, again);
export const useReturned = (runtime: Watched, again: () => void) => useBack(onReturned, runtime, again);

/** `useReturned` for what a computer gives only to a phone that follows the chat: one that started again meanwhile knows of no follow, so the chat is followed first. */
export function useFollowedAgain(runtime: MobileRuntime, chatId: string, again: () => void) {
  const run = useRef(again);
  run.current = again;
  useEffect(() => {
    let turn = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const follow = (mine: number, tries: number) =>
      void ensureFollowed(runtime, chatId).then(
        () => {
          if (mine === turn) run.current();
        },
        () => {
          if (mine === turn && tries < READ_AGAIN_MS.length) timer = setTimeout(() => follow(mine, tries + 1), READ_AGAIN_MS[tries]);
        },
      );
    const off = onReturned(runtime, () => {
      clearTimeout(timer);
      follow(++turn, 0);
    });
    return () => {
      turn = -1;
      clearTimeout(timer);
      off();
    };
  }, [runtime, chatId]);
}
