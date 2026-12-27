// What JavaScript keeps of the chat's scroll: the jump disc's store, its three commands (pin, toEnd, scrollTo) and the reader's place.
import { useCallback, useEffect, useRef } from 'react';
import { type AwayStore, createAwayStore } from '../remote/awayStore';
import type { ChatState, SurfaceHandle } from './chatSurfaceNative';

export { type AwayStore, type ArrowLevel, createAwayStore } from '../remote/awayStore';

/**
 * The chat's scroll, as far as JavaScript has a say. `chat` is the chat's id (another one starts at its end); `waiting` names the cards that
 * need the person's answer (the jump arrow is marked then); `onSettled` runs when the finger and the glide are over (older rows are released then).
 */
export function useChatSurface(chat: string, waiting = '', onSettled?: () => void) {
  const store = useRef<AwayStore | null>(null);
  store.current ??= createAwayStore(waiting);
  const away = store.current;
  const handle = useRef<SurfaceHandle | null>(null);
  // a command waits for the surface's first word: its first layout starts the chat anew and forgets what it was asked before
  const queued = useRef<((surface: SurfaceHandle) => void)[]>([]);
  const laidOut = useRef(false);
  const following = useRef(true);
  const settled = useRef(onSettled);
  settled.current = onSettled;
  const seen = useRef(chat);

  // another chat: start at its end, with nothing waiting from the last one
  if (seen.current !== chat) {
    seen.current = chat;
    queued.current = [];
    following.current = true;
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: another chat is the trigger
  useEffect(() => away.setAway(false), [away, chat]);
  useEffect(() => away.setWaiting(waiting), [away, waiting]);

  const send = useCallback((command: (surface: SurfaceHandle) => void) => {
    if (handle.current && laidOut.current) command(handle.current);
    else queued.current.push(command);
  }, []);

  const surfaceRef = useCallback((surface: SurfaceHandle | null) => {
    handle.current = surface;
    // one that comes in its place has its first layout to come
    laidOut.current = false;
  }, []);

  const pin = useCallback((id: string) => send((surface) => void surface.pin(id)), [send]);
  const toEnd = useCallback(() => send((surface) => void surface.toEnd()), [send]);

  /** Every jump from outside goes here, not to the list's own scrollTo: the surface knows the header's inset and leaves following in the same call. Jumps are instant. */
  const scrollTo = useCallback((y: number) => send((surface) => void surface.scrollTo(y)), [send]);

  const onState = useCallback(
    (event: { nativeEvent: ChatState }) => {
      following.current = event.nativeEvent.following;
      away.setAway(event.nativeEvent.away);
      laidOut.current = true;
      if (handle.current) for (const command of queued.current.splice(0)) command(handle.current);
    },
    [away],
  );
  const onSettledEvent = useCallback(() => settled.current?.(), []);

  return {
    store: away,
    /** The native surface's ref and events (spread on `ChatSurface`). */
    surface: { ref: surfaceRef, onState, onSettled: onSettledEvent },
    pin,
    toEnd,
    scrollTo,
    /** The reader is not at the end (they left it, or a sent message is pinned): rows read again keep what is above them. */
    left: useCallback(() => !following.current, []),
  };
}

export type ChatSurfaceController = ReturnType<typeof useChatSurface>;
