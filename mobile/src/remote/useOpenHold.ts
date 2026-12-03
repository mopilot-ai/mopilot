// A chat that has just opened is still laying out (#6044): rows measure after the first scroll to the end, and a native view swaps in at a slightly different height, so the offset can move up with no finger while the content grows. Until the layout has been still for a moment, or a finger touches the list, such a move is the layout and not the reader leaving the end.
import { useEffect, useMemo } from 'react';
import { AccessibilityInfo } from 'react-native';

/** The content has to stay as it is this long (ms) after its last growth before a move up counts as the reader's. */
export const OPEN_SETTLE = 600;
/** A chat that keeps changing its content is held no longer than this (ms) from its opening: a stream arriving is not a layout. */
export const OPEN_CAP = 5000;

export function useOpenHold() {
  const hold = useMemo(() => {
    let since = Date.now();
    let until = 0;
    let touched = false;
    // a screen reader scrolls the list with no finger: its moves are the reader's, so nothing is held for it
    let reader = false;
    return {
      /** A chat opened: the hold begins afresh. */
      reset() {
        since = Date.now();
        until = 0;
        touched = false;
      },
      /** The content changed size: the layout is still moving for another {@link OPEN_SETTLE}. */
      grew() {
        const now = Date.now();
        if (!touched && now - since < OPEN_CAP) until = now + OPEN_SETTLE;
      },
      /** The Mac's rows replaced the saved ones under a reader who has not touched the list: that swap is a layout of its own, held from now for as long as an opening is. */
      rearm() {
        since = Date.now();
        if (!touched) until = since + OPEN_SETTLE;
      },
      /** A finger landed on the list: the view is the reader's from here. */
      touched() {
        touched = true;
      },
      /** Whether a screen reader is on (read once at mount). */
      screenReader(on: boolean) {
        reader = on;
      },
      /** Whether a move of the view with no finger behind it is still the layout's. */
      holding: () => !reader && !touched && Date.now() < until,
    };
  }, []);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isScreenReaderEnabled()
      .then((on) => alive && hold.screenReader(on))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [hold]);
  return hold;
}

/** The Mac's rows replaced the saved ones (`swaps` went up): the swap is a layout of its own, so the opening is held again for it. */
export function useRearmOnSwap(hold: { rearm: () => void }, swaps: number) {
  useEffect(() => {
    if (swaps > 0) hold.rearm();
  }, [hold, swaps]);
}
