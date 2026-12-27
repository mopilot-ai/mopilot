// What the native-text gate is told of a chat's list: a chat opening, the content its runs measure themselves against, and where a followed list's window stands before any scroll report.
import { type ComponentRef, type MutableRefObject, useEffect, useMemo } from 'react';
import type { ScrollView } from 'react-native';
import { nativeGate } from '../presentation/nativeGate';

/** A chat opened, and the content node the runs measure against: all the native surface's chat needs of the gate. */
export function useNativeGateOpen(reset: string, ref: MutableRefObject<ComponentRef<typeof ScrollView> | null>) {
  // a chat opened: its runs stay React text until the first screens are still (#5369). Before its rows render, so none of them is drawn natively first.
  useMemo(() => {
    void reset;
    nativeGate.open();
  }, [reset]);
  // a run measures itself against the list's content (see nativeGate.attach)
  useEffect(() => nativeGate.attach(() => (ref.current as { getInnerViewRef?: () => unknown } | null)?.getInnerViewRef?.() ?? null), [ref]);
}

export function useNativeWindow(
  reset: string,
  ref: MutableRefObject<ComponentRef<typeof ScrollView> | null>,
  following: { current: boolean },
  size: MutableRefObject<{ content: number; view: number }>,
) {
  useNativeGateOpen(reset, ref);
  // a chat that opens and is followed to its end may never send a scroll report (the list has nothing to scroll, or is already where it is told to be), and the native-text gate would not know where its window stands: the window of a followed list is its end, from the sizes the list reported (a report, when one comes, replaces this)
  return () => {
    const { content, view } = size.current;
    if (!nativeGate.viewport() && following.current && view > 0) nativeGate.view(Math.max(0, content - view), view);
  };
}
