// The room the recycled list keeps under its last row for what is drawn over it (the Changes chip, the floating composer's own lift) and for a sent message's pin, as one number: the list never resizes, so nothing under the reader moves when the chip comes or goes.

/** The chip's height while it is shown, else 0. */
export const chipInset = (height: number, shown: boolean): number => (shown && height > 0 ? Math.round(height) : 0);

/**
 * The padding under the last row: the floating composer's own lift (0 where it docks below instead), the chip's height above that, and the room
 * a pinned message needs under it. The room is the content's minimum height the follow hook keeps (`reserve`, undefined when no pin holds one),
 * turned into padding by what the content already has: the chip's inset counts toward it, so the two are not added; the lift always is, since it
 * is room the composer itself takes, not the chip's.
 */
export function bottomInset({
  chip,
  room,
  content,
  lift,
}: {
  chip: number;
  room: number | undefined;
  content: number;
  lift: number;
}): number {
  const need = room === undefined ? 0 : Math.max(0, room - content);
  return lift + Math.max(chip, need);
}

/** Where the chip is drawn: over the list's bottom edge, above the floating composer's own lift, never in the column the list is laid out in. */
export const chipOverlay = (lift: number) => ({ position: 'absolute', left: 0, right: 0, bottom: lift }) as const;
