// "Open chats where you left off": which message stood at the top of a chat's view when it was left, and going back to
// it when something new came since. A chat left at its end, or with nothing new, opens at its end as before.
import { useCallback, useEffect, useEffectEvent, useRef, type RefObject } from 'react';
import { useStore } from '../../../store/core';

/** How far below the view's top a jump puts its message (view/messageJumps.ts). */
const JUMP_GAP = 16;
/** How many earlier pages are fetched to reach a kept message, before it counts as gone. */
const MAX_PAGES = 50;
/** What says the reader took the view over while earlier pages were coming. */
const TAKEN = ['wheel', 'touchstart', 'pointerdown', 'keydown'];

type Spot = { message: string; offset: number };

/** The message the view's top is in (the last one that starts above it), and how far down it the top is. */
function topMessage(scroll: HTMLElement): Spot | null {
  const top = scroll.getBoundingClientRect().top + JUMP_GAP;
  const anchors = [...scroll.querySelectorAll<HTMLElement>('[data-navigation-id]')];
  const at = anchors.findLast((a) => a.getBoundingClientRect().top <= top) ?? anchors[0];
  if (!at) return null;
  return { message: at.dataset.navigationId as string, offset: Math.max(0, Math.round(top - at.getBoundingClientRect().top)) };
}

/** The id of the chat's latest message, yours or a reply: another one means something new came. */
export function latestMessageId(turns: readonly { items: readonly { id: string; type: string }[] }[]): string | undefined {
  return turns.at(-1)?.items.findLast((i) => i.type === 'agentMessage' || i.type === 'userMessage')?.id;
}

export function useReadingPlace({
  threadId,
  loaded,
  newest,
  scrollRef,
  following,
  jumpTarget,
  navigateTo,
  loadOlder,
}: {
  threadId: string;
  loaded: boolean;
  /** the chat's latest message, yours or a reply */
  newest: string | undefined;
  scrollRef: RefObject<HTMLElement | null>;
  following: () => boolean;
  /** a jump already asked for (a search result, a link to a message): it is never overridden */
  jumpTarget: RefObject<string | null>;
  navigateTo: (id: string, instant: boolean, down: number) => void;
  /** fetches one earlier page of the chat on screen */
  loadOlder: () => Promise<void>;
}) {
  // by chat: one view shows one chat after another, and the new one is drawn before the old one's cleanup runs
  const places = useRef(new Map<string, Spot | null>());
  const latest = useRef(new Map<string, string>());
  if (newest) latest.current.set(threadId, newest);

  const note = useCallback(() => {
    // asked for on every scrolled frame: with the setting off no message is looked for or measured
    if (!useStore.getState().prefs.reopenWhereLeft) return;
    const scroll = scrollRef.current;
    if (scroll && places.current.has(threadId)) places.current.set(threadId, following() ? null : topMessage(scroll));
  }, [threadId, scrollRef, following]);

  // runs after the view's own "start at the bottom" for this chat, in the same frame order
  const open = useEffectEvent(async (chat: string, stopped: () => boolean) => {
    const state = useStore.getState();
    const left = state.readingPlaces[chat];
    const newest = latest.current.get(chat);
    if (!state.prefs.reopenWhereLeft || !left || left.last === newest || jumpTarget.current !== null) {
      places.current.set(chat, null);
      return;
    }
    const cursor = () => useStore.getState().runtime[chat]?.olderCursor;
    // nothing is noted while looking: a visit that ends first leaves the kept place as it was
    places.current.delete(chat);
    for (let page = 0; ; page++) {
      navigateTo(left.message, true, left.offset);
      if (jumpTarget.current === left.message) break;
      const from = cursor();
      // a message that is gone leaves the view at its end
      if (!from || page === MAX_PAGES) return void places.current.set(chat, null);
      await loadOlder();
      // the page is drawn, so the jump can find it
      await new Promise((drawn) => requestAnimationFrame(drawn));
      if (stopped()) return;
      // the reader went somewhere else, or something was sent meanwhile: the view is theirs
      if (jumpTarget.current !== null || latest.current.get(chat) !== newest) return void places.current.set(chat, null);
      // the page did not come: the place is kept for the next visit
      if (cursor() === from) return;
    }
    places.current.set(chat, { message: left.message, offset: left.offset });
  });
  useEffect(() => {
    if (!loaded) return;
    let over = false;
    const scroll = scrollRef.current;
    const stop = () => {
      over = true;
      // the reader has the view: where they are is what is noted from here
      if (!places.current.has(threadId)) places.current.set(threadId, null);
    };
    const frame = requestAnimationFrame(() => {
      for (const type of TAKEN) scroll?.addEventListener(type, stop, { passive: true });
      void open(threadId, () => over);
    });
    return () => {
      over = true;
      cancelAnimationFrame(frame);
      for (const type of TAKEN) scroll?.removeEventListener(type, stop);
    };
  }, [threadId, loaded, scrollRef]);

  useEffect(() => {
    const keep = () => {
      const spot = places.current.get(threadId);
      // never opened here (still loading): what was kept stands
      if (spot === undefined) return;
      places.current.delete(threadId);
      useStore.setState((s) => {
        const last = latest.current.get(threadId);
        const { [threadId]: before, ...rest } = s.readingPlaces;
        if (s.prefs.reopenWhereLeft && spot && last) return { readingPlaces: { ...rest, [threadId]: { ...spot, last } } };
        return before ? { readingPlaces: rest } : s;
      });
    };
    window.addEventListener('pagehide', keep);
    return () => {
      window.removeEventListener('pagehide', keep);
      keep();
    };
  }, [threadId]);

  return note;
}
