// Computes when the earlier-message list should prefetch from the current scroll position.
/** A scroll within this many points of the top, under a finger, asks for the page before. */
export const NEAR_TOP = 120;
/** A scroll within this many screens of the top (and at least AHEAD_MIN points) asks for the page before with no finger needed, so the rows are there before the reader arrives. */
export const AHEAD_SCREENS = 3;
export const AHEAD_MIN = 1500;
/** Pages asked for one after another with no finger on the list: past this, a list that does not hold the reader's place would run down to the start of the chat (#4734), so a finger must ask. */
export const MAX_CHAIN = 4;
/** After a page lands, scroll reports made before the screen drew it (an offset from before the page) ask for nothing for this long (ms). */
export const SETTLE_MS = 300;

export type Scrolled = { nativeEvent?: { contentOffset?: { y?: number }; layoutMeasurement?: { height?: number } } };

export function earlierScroll(event: Scrolled, armed: boolean, chain: number, sinceLastPage: number) {
  const y = event.nativeEvent?.contentOffset?.y ?? Infinity;
  const view = event.nativeEvent?.layoutMeasurement?.height ?? 0;
  const atTop = armed && y <= NEAR_TOP;
  // the list's size is known, the reader is within a few screens of the top, the chain is short and no page has just landed
  const ahead = !atTop && view > 0 && y <= Math.max(AHEAD_MIN, view * AHEAD_SCREENS) && chain < MAX_CHAIN && sinceLastPage > SETTLE_MS;
  return { atTop, ahead };
}
