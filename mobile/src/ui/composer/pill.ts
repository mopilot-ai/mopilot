// How much room the list that hosts a floating composer pill leaves under its last row (plan R6, D13); pure, so the screens that host it and the tests share one rule.
/** Air between the last row and the pill's top edge. */
export const PILL_GAP = 8;

/**
 * `height` is what the pill reported through `onHeight` (its own bottom padding included). `keyboardHeight` is how much of the list's bottom edge the keyboard
 * covers: 0 when the screen already lifts the container above it (a KeyboardAvoidingView does), the keyboard's height when the list runs under it.
 * The result is the `paddingBottom` of the list's content, so the newest row can always be scrolled clear of the pill.
 */
export function pillInset(height: number, keyboardHeight = 0): number {
  return Math.ceil(Math.max(0, height)) + PILL_GAP + Math.max(0, Math.ceil(keyboardHeight));
}
