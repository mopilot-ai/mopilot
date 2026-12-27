// Where a grouped row puts its value so a long name is never squeezed to a letter a line: pure rules, with the sizes of design gate G3.

/** A plain row is at least this high, a row with a second line this high; both grow with the text, never shrink. */
export const ROW_HEIGHT = 52;
export const ROW_HEIGHT_WITH_DETAIL = 68;
/** Text inside a group starts this far from its edge, and a separator is this far from both edges. */
export const ROW_INSET = 20;
/** The widest an inline value may be, as a share of the row; the name keeps the rest. */
export const VALUE_SHARE = 0.6;
/** A value this wide (in Latin letters; a Chinese character counts twice) no longer sits beside the name: it goes under it. */
export const VALUE_BESIDE_MAX = 22;
/** A name keeps one line up to this many letters; a longer one may wrap between its words. */
const NAME_ON_ONE_LINE = 16;
/** What a sheet's row needs besides the two texts (margins, insets, gaps, the chevron), and the width of a letter of `body`, in points. */
const ROW_WITHOUT_TEXT = 134;
const LETTER = 8.2;

/** The width a word takes, in Latin letters: wide characters (Chinese, Japanese, Korean, full-width forms) count as two. */
export const letterWidth = (text: string): number => {
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0) as number;
    width += code >= 0x2e80 && code <= 0xffef ? 2 : 1;
  }
  return width;
};

/**
 * Whether the value goes under the name rather than at the right. It does at large text (beside the name it would take the width), when it is
 * too long to fit beside a name at all (a folder or computer name such as "old-mini"'s neighbour), and when this phone is too narrow for the
 * two on one line ("Permissions" beside "Default permissions" on 375 points broke the name within its word).
 */
export const valueBelow = (name: string, value: string | undefined, large: boolean, screen: number): boolean => {
  if (!value) return false;
  const letters = letterWidth(value);
  const room = (screen - ROW_WITHOUT_TEXT) / LETTER;
  return large || letters > VALUE_BESIDE_MAX || Math.min(letterWidth(name), NAME_ON_ONE_LINE) + letters > room;
};

/** The row's least height. */
export const rowHeight = (hasDetail: boolean): number => (hasDetail ? ROW_HEIGHT_WITH_DETAIL : ROW_HEIGHT);

/** How a group looks: a sheet's (radius 26, text at 20, rows 52 and 68) or a Settings page's (radius 20, text at 16, rows 48 and 60). */
export type GroupLook = { radius: number; inset: number; row: number; rowDetail: number; pad: number };
export const SHEET_LOOK: GroupLook = { radius: 26, inset: ROW_INSET, row: ROW_HEIGHT, rowDetail: ROW_HEIGHT_WITH_DETAIL, pad: 13 };
export const PAGE_LOOK: GroupLook = { radius: 20, inset: 16, row: 48, rowDetail: 60, pad: 8 };
