// The sheet card's measured geometry (design gate G3) and the pure rules a pull on it follows, kept apart from the component so each can be tested without a screen.

/** The card floats this far from the left, right and bottom of the screen, and stops this far under the safe top. */
export const SHEET_INSET = 8;
/** The top corners of the card. */
export const TOP_RADIUS = 36;
/** What a screen with square corners, or one this table does not know, gets at the bottom: the same as the top. */
export const SQUARE_BOTTOM_RADIUS = 36;
export const GRABBER = { width: 58, height: 4, top: 6 } as const;
/** The ✕ or ‹ glass disc and its distance from the card's top and left. */
export const CLOSE = { size: 44, inset: 20 } as const;
/** A group in the sheet and the text inside it. */
export const GROUP = { inset: 20, radius: 26 } as const;

/**
 * The corner radius of the screen by its size in points. iOS does not tell an app, so these are the known iPhones; each is
 * keyed `width x height` of the portrait window.
 */
const SCREEN_RADIUS: Record<string, number> = {
  '375x812': 39,
  '414x896': 41.5,
  '390x844': 47.33,
  '428x926': 53.33,
  '393x852': 55,
  '430x932': 55,
  '402x874': 62,
  '440x956': 62,
};

/**
 * The card's bottom radius, concentric with the screen's corner: the screen radius minus the 8 pt the card is inset. Unknown
 * windows and phones with square corners (a home button) get the top radius, so the card is a plain rounded slab there.
 */
export const bottomRadius = (width: number, height: number): number => {
  const screen = SCREEN_RADIUS[`${Math.min(width, height)}x${Math.max(width, height)}`];
  if (screen === undefined) return SQUARE_BOTTOM_RADIUS;
  return Math.max(0, Math.round((screen - SHEET_INSET) * 100) / 100);
};

/** The tallest the card may be: from the safe top plus its inset down to its inset above the screen's bottom edge. */
export const maxSheetHeight = (windowHeight: number, safeTop: number): number => Math.max(0, windowHeight - safeTop - SHEET_INSET * 2);

/** How tall the card is: its content, until the large detent (the tallest it may be), after which the content scrolls and the header and footer stay. */
export const cardHeight = (header: number, content: number, footer: number, max: number): { height: number; scrolls: boolean } => {
  const natural = header + content + footer;
  return natural > max ? { height: max, scrolls: true } : { height: natural, scrolls: false };
};

/**
 * What a pull on the card does with the finger's travel `translation` (down positive). A pull that began on the header drags the
 * card at once. One that began in the content scrolls it first: while the content has room above it (`scrollY` > 0) the card stays and
 * `base` follows the finger, so the drag starts from where the content reached its top. A finger moving back up past where the drag
 * began hands the touch to the content again by moving `base` up with it.
 */
export const pullStep = (onHeader: boolean, scrollY: number, translation: number, base: number): { dy: number; base: number } => {
  'worklet';
  if (!onHeader && scrollY > 0) return { dy: 0, base: translation };
  const dy = translation - base;
  return dy < 0 ? { dy: 0, base: translation } : { dy, base };
};
