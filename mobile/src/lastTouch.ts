// Where the last finger went down: a menu that something held opens stands there when what was held is a word in a native text, which has no view of its own, or fills the screen.
import type { Finger } from './platform/heldMenu';

type Touch = { nativeEvent: { pageX?: number; pageY?: number } };
let last: Finger | null = null;

/** On the app's outermost view: every touch passes it. */
export function noteTouch({ nativeEvent: { pageX, pageY } }: Touch) {
  if (pageX !== undefined && pageY !== undefined) last = [pageX, pageY];
}
/** Null before the first touch. */
export const touchedAt = () => last;
