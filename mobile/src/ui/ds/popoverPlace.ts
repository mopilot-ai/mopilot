// Where a popover goes: it grows out of its control from one corner, flips to the other side when the page's edge is in the way, and is shifted (and capped) to stay inside the safe area. Pure, so every corner and the small phones can be tested.

export type Rect = { x: number; y: number; width: number; height: number };
/** The corner the popover shares with its control and the way it grows from there: `up-right` keeps the control's left and bottom edge (the plus menu over the composer), `down-left` its top and right edge (the header menu over its capsule). */
export type Grow = 'up-right' | 'up-left' | 'down-right' | 'down-left';
export type Insets = { top: number; bottom: number; left: number; right: number };

/** The popover keeps this far from the safe area's left and right edge; above and below it may reach the safe area itself, because the control it covers (the header capsule, the composer) stands there. */
export const POPOVER_MARGIN = 8;
export const POPOVER_WIDTH = 250;
/** A label and its value fit beside each other up to this many letters together (a Chinese character counts twice). */
export const POPOVER_ROW_LETTERS = 16;

export type Placement = {
  left: number;
  top: number;
  /** capped to the room there is; the rows scroll when `scrolls` */
  width: number;
  height: number;
  scrolls: boolean;
  /** the way it grows after any flip */
  grow: Grow;
  /** the point it scales from, in the popover's own space: the corner it shares with the control */
  origin: { x: number; y: number };
};

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

/** `anchor` is in window points, like the window and the safe-area insets. `size` is the popover's natural size (its rows measured). */
export const placePopover = (input: {
  anchor: Rect;
  grow: Grow;
  size: { width: number; height: number };
  window: { width: number; height: number };
  insets: Insets;
}): Placement => {
  const { anchor, size, window, insets } = input;
  const minX = insets.left + POPOVER_MARGIN;
  const maxX = window.width - insets.right - POPOVER_MARGIN;
  const minY = insets.top;
  const maxY = window.height - insets.bottom;
  const width = Math.min(size.width, Math.max(0, maxX - minX));
  const anchorRight = anchor.x + anchor.width;
  const anchorBottom = anchor.y + anchor.height;

  // vertical: share the control's bottom edge and grow up, or its top edge and grow down; the other side when this one is too small, else the larger side, capped
  let up = input.grow.startsWith('up');
  const roomUp = anchorBottom - minY;
  const roomDown = maxY - anchor.y;
  const room = (isUp: boolean) => (isUp ? roomUp : roomDown);
  if (room(up) < size.height && room(!up) >= size.height) up = !up;
  else if (room(up) < size.height && room(!up) > room(up)) up = !up;
  const height = Math.min(size.height, Math.max(0, room(up)));
  const top = clamp(up ? anchorBottom - height : anchor.y, minY, maxY - height);

  // horizontal: share the control's left edge and grow right, or its right edge and grow left; the other side when this one runs out, else shifted inside
  let right = input.grow.endsWith('right');
  const fitsRight = anchor.x + width <= maxX;
  const fitsLeft = anchorRight - width >= minX;
  if (right && !fitsRight && fitsLeft) right = false;
  else if (!right && !fitsLeft && fitsRight) right = true;
  const left = clamp(right ? anchor.x : anchorRight - width, minX, maxX - width);

  return {
    left,
    top,
    width,
    height,
    scrolls: height < size.height,
    grow: `${up ? 'up' : 'down'}-${right ? 'right' : 'left'}`,
    // the shared corner, kept inside the popover when a shift moved it away from the control
    origin: {
      x: clamp((right ? anchor.x : anchorRight) - left, 0, width),
      y: clamp((up ? anchorBottom : anchor.y) - top, 0, height),
    },
  };
};

/** Whether the values go under their labels, as a system menu puts them: all of them when one has no room beside its label. `rows`: the letters of each label with its value. */
export const valuesBelow = (rows: readonly number[], large: boolean): boolean =>
  large || rows.some((letters) => letters > POPOVER_ROW_LETTERS);
