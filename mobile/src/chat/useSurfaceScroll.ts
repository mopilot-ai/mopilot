// The chat's scroll on the native surface, in the shape ThreadList uses: JavaScript says pin, end and jump; the surface owns the offset and tells its mode. What stays here is the feed of the gate, the opening hold, the list's anchoring mode and the visible window the page logic reads.
import { type ComponentRef, type MutableRefObject, useCallback, useMemo, useRef } from 'react';
import type { ScrollView } from 'react-native';
import { readerMoves } from './useFieldInSight';
import { nativeGate } from '../presentation/nativeGate';
import { useNativeGateOpen } from '../remote/useNativeWindow';
import { useOpenHold } from '../remote/useOpenHold';
import type { ChatState } from './chatSurfaceNative';
import { tapAway } from './tapAway';
import { useChatSurface } from './useChatSurface';

/** The space between the last row and the dock, as the surface keeps it. */
export const SURFACE_GAP = 16;

type Mode = 'end' | 'pinned' | 'free';
/** The surface's word for its mode, as the page keeps it. */
const MODES: Record<ChatState['mode'], Mode> = { following: 'end', pinned: 'pinned', free: 'free' };
export type Report = {
  nativeEvent: { contentOffset: { y: number }; contentSize: { height: number }; layoutMeasurement: { height: number } };
};

/** What the list reports, as the part of it a reader sees: the view stops where the dock starts. */
export function visibleReport<E extends Report>(event: E, dock: number): E {
  const { layoutMeasurement } = event.nativeEvent;
  return {
    ...event,
    nativeEvent: {
      ...event.nativeEvent,
      layoutMeasurement: { ...layoutMeasurement, height: Math.max(0, layoutMeasurement.height - dock - SURFACE_GAP) },
    },
  };
}

export function useSurfaceScroll(chat: string, waiting: string, release: () => void) {
  const base = useChatSurface(chat, waiting, release);
  const hold = useOpenHold();
  const list = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const dock = useRef(0);
  const seen = useRef(chat);
  const mode = useRef<Mode>('end');
  const watchers = useRef(new Set<() => void>()).current;
  const setMode = useCallback(
    (next: Mode) => {
      if (mode.current === next) return;
      mode.current = next;
      for (const watcher of [...watchers]) watcher();
    },
    [watchers],
  );
  // another chat: the end, no pin, the opening begins again
  if (seen.current !== chat) {
    seen.current = chat;
    mode.current = 'end';
    hold.reset();
  }
  useNativeGateOpen(chat, list as MutableRefObject<ComponentRef<typeof ScrollView> | null>);

  const surface = useMemo(
    () => ({
      ref: base.surface.ref,
      onSettled: base.surface.onSettled,
      onState: (event: { nativeEvent: ChatState }) => {
        base.surface.onState(event);
        // the page guesses nothing: what it set itself (pin, toEnd) stands until the surface's next word, which is the mode itself
        setMode(MODES[event.nativeEvent.mode]);
      },
    }),
    [base.surface, setMode],
  );

  /**
   * Every jump from outside goes through this: the list's own coordinates, the surface's scrollTo, leaving following in the same call. A jump is instant (no
   * `animated`). Made once and kept, so a reader that holds it across a render (a quote jump waiting for a measure) still holds the page's adapter.
   */
  const { scrollTo, toEnd, pin } = base;
  const scroller = useMemo(
    () => ({
      current: {
        getInnerViewRef: () => (list.current as { getInnerViewRef?: () => unknown } | null)?.getInnerViewRef?.() ?? null,
        scrollTo: ({ y }: { y: number }) => {
          nativeGate.open();
          scrollTo(Math.max(0, y));
        },
        scrollToEnd: () => toEnd(),
      },
    }),
    [scrollTo, toEnd],
  );

  const props = useMemo(
    () => ({
      onScroll: () => undefined,
      onScrollBeginDrag: () => {
        hold.touched();
        readerMoves();
        nativeGate.activity();
      },
      onScrollEndDrag: () => undefined,
      onMomentumScrollEnd: () => undefined,
      onTouchEnd: tapAway,
      onContentSizeChange: () => hold.grew(),
    }),
    [hold],
  );
  const subscribe = useCallback(
    (watcher: () => void) => {
      watchers.add(watcher);
      return () => void watchers.delete(watcher);
    },
    [watchers],
  );
  /** The list keeps the row being read in place when rows join above, in the reader's own place only. */
  const mvcp = useMemo(() => ({ subscribe, get: () => mode.current === 'free' }), [subscribe]);
  /** A sent message is pinned: older rows wait (the pin does not follow rows that join above it) and join when the reader leaves the pin. */
  const pinned = useMemo(() => ({ subscribe, get: () => mode.current === 'pinned' }), [subscribe]);

  const toTop = (id: string) => {
    setMode('pinned');
    pin(id);
  };
  return {
    native: true as const,
    ref: list,
    scroller,
    props,
    scrollProps: {
      scrollEventThrottle: 32,
      keyboardShouldPersistTaps: 'handled' as const,
      keyboardDismissMode: 'on-drag' as const,
      // the surface owns the insets and the offset
      contentInsetAdjustmentBehavior: 'never' as const,
      automaticallyAdjustContentInsets: false,
    },
    /** The scroll event as the page logic reads it (the gate is fed here too): the window a reader sees, not the whole list. */
    read: <E extends Report>(event: E): E => {
      const shown = visibleReport(event, dock.current);
      const { contentOffset, layoutMeasurement } = shown.nativeEvent;
      nativeGate.activity();
      nativeGate.view(contentOffset.y, layoutMeasurement.height);
      return shown;
    },
    contentStyle: { paddingBottom: 0 },
    mvcp,
    pinned,
    endMarker: null,
    hold,
    awayStore: base.store,
    holds: true,
    /** The jump disc: the end, following again. */
    jump: () => {
      nativeGate.open();
      setMode('end');
      toEnd();
    },
    left: () => mode.current !== 'end',
    holdsPin: () => mode.current === 'pinned',
    // the surface finds the message by its mark, whenever it is asked
    pin: toTop,
    pinRow: toTop,
    /** The dock's height, from its layout: the surface reads it natively, the page logic here. */
    setDock: (height: number) => {
      dock.current = height;
    },
    controller: { ...base, surface },
  };
}
