// One shape for the chat's scroll: on an iPhone with the native module it is the surface's owner, elsewhere today's follow hook, so ThreadList and ChatFrame never ask which.
import type { ComponentRef, MutableRefObject, ReactNode } from 'react';
import { type ScrollView, View, type ViewStyle } from 'react-native';
import { type AwayStore } from '../remote/awayStore';
import { useFollowEnd } from '../remote/useFollowEnd';
import { type Report, useSurfaceScroll } from './useSurfaceScroll';

type Handlers = {
  onScroll: (event: never) => void;
  onScrollBeginDrag: () => void;
  onScrollEndDrag: (event?: { nativeEvent?: { velocity?: { y?: number } } }) => void;
  onMomentumScrollEnd: () => void;
};

export type ChatScroll = {
  /** The native surface owns the scroll. */
  native: boolean;
  /** The list's own ref. */
  ref: MutableRefObject<ComponentRef<typeof ScrollView> | null>;
  /** What Find, a quote and the overlays scroll by: the list itself, or the surface's adapter (the list's own coordinates, the native scrollTo). */
  scroller: { current: unknown };
  /** The list's handlers and the props that go with them (spread on the ScrollView after the earlier rows' own). */
  props: Handlers & Record<string, unknown>;
  /** Other props of the ScrollView. */
  scrollProps: Record<string, unknown>;
  /** A scroll report as the page logic (earlier rows, the window) reads it. */
  read: <E extends Report>(event: E) => E;
  /** The list content's reserve and bottom padding. */
  contentStyle: ViewStyle;
  /** Whether the list keeps the row being read in place when rows join above. */
  mvcp: { subscribe: (watcher: () => void) => () => void; get: () => boolean };
  /** A sent message is pinned: older rows wait until the reader leaves it (the surface path only; the older path never says so). */
  pinned: { subscribe: (watcher: () => void) => () => void; get: () => boolean };
  /** Props for the zero-height last child of the list, when the path wants one. */
  endMarker: Record<string, unknown> | null;
  hold: { holding: () => boolean; rearm: () => void };
  awayStore: AwayStore;
  holds: boolean;
  jump: () => void;
  /** The reader does not go with the end: they read elsewhere, or a message is pinned. */
  left: () => boolean;
  /** The last pin still stands: the reader has not moved the list since (a tap on a row leaves it). */
  holdsPin: () => boolean;
  /** A message was sent: scroll it to the top. `id` is its mark; `text` is for the older path's ghost bubble. */
  pin: (id: string, text?: string) => void;
  /** The same for a message that is among the rows already (the surface path only: the older path knows a message's place only from the tap on). */
  pinRow?: (id: string) => void;
  /** The dock's height (the surface path), told by its layout. */
  setDock: (height: number) => void;
  /** The surface's controller (the surface path only). */
  controller: ReturnType<typeof useSurfaceScroll>['controller'] | null;
};

const still = { subscribe: () => () => undefined };

function useOlderScroll(chat: string, waiting: string, release: () => void): ChatScroll {
  const follow = useFollowEnd(chat, waiting, release);
  return {
    native: false,
    ref: follow.ref as ChatScroll['ref'],
    scroller: follow.ref,
    props: follow.props as unknown as ChatScroll['props'],
    scrollProps: { scrollEventThrottle: 32, keyboardShouldPersistTaps: 'handled', keyboardDismissMode: 'on-drag' },
    read: (event) => event,
    contentStyle: { paddingBottom: 16, minHeight: follow.reserve },
    mvcp: { ...still, get: () => !follow.pinArmed },
    pinned: { ...still, get: () => false },
    endMarker: follow.endMarker as unknown as Record<string, unknown>,
    hold: follow.hold,
    awayStore: follow.awayStore,
    holds: follow.reserve === undefined,
    jump: follow.jump,
    left: follow.left,
    holdsPin: follow.holdsPin,
    pin: (_id, text) => follow.pin(text),
    setDock: () => undefined,
    controller: null,
  };
}

/**
 * `native` is read once when the chat screen opens (a chat never changes owner while it is open), so the one hook below is the same one for the
 * life of the screen. `release` runs when the finger and the glide are over, for older rows that waited.
 */
export function useChatScroll(native: boolean, chat: string, waiting: string, release: () => void): ChatScroll {
  // biome-ignore lint/correctness/useHookAtTopLevel: `native` does not change for a mounted screen
  return native ? useSurfaceScroll(chat, waiting, release) : useOlderScroll(chat, waiting, release);
}

/** The older path's last child, or nothing. */
export function EndMarker({ scroll }: { scroll: ChatScroll }): ReactNode {
  return scroll.endMarker ? <View {...scroll.endMarker} /> : null;
}
