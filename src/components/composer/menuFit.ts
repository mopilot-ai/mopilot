// A composer menu's width inside its chat column, so a menu never crosses into a side pane whose page hides under it.
import { useLayoutEffect, useState } from 'react';

/** The permission menu's designed width (ComposerMenus.tsx, HostPermissionPicker.tsx, harnessPicker/ModePicker.tsx). */
export const PERMISSION_MENU_WIDTH = 460;
/** Clear space the menu keeps from the chat column's edge, as a popover keeps from the window's (ui/Popover.tsx). */
const EDGE = 8;
/** The menu's own minimum (`.menu` in styles/app/popovers.css): below this it reads better to cross the edge than to shrink. */
const MIN = 180;

/**
 * `preferred`, narrowed so a menu opened at `anchorLeft` stays inside a chat column ending at `columnRight`.
 * A column with no layout (its right edge 0, as in a test or before the first paint) keeps `preferred`.
 */
export function fittedMenuWidth(
  anchorLeft: number,
  columnRight: number,
  preferred = PERMISSION_MENU_WIDTH,
  min = MIN,
  edge = EDGE,
): number {
  if (!(columnRight > 0) || columnRight <= anchorLeft) return preferred;
  const room = Math.floor(columnRight - anchorLeft - edge);
  return room >= preferred ? preferred : Math.max(min, room);
}

/**
 * The width for a menu anchored at `anchor` while it is `open`: measured once it opens and again when the chat column
 * or the anchor resizes. `narrow` says descriptions should wrap rather than run under the column's edge.
 */
export function useFittedMenuWidth(anchor: HTMLElement | null, open: boolean, preferred = PERMISSION_MENU_WIDTH) {
  const [fit, setFit] = useState({ width: preferred, narrow: false });
  useLayoutEffect(() => {
    if (!anchor || !open) return;
    const column = anchor.closest<HTMLElement>('.thread-composer-area, .home-composer');
    const measure = () => {
      const width = column
        ? fittedMenuWidth(anchor.getBoundingClientRect().left, column.getBoundingClientRect().right, preferred)
        : preferred;
      const narrow = width < preferred;
      setFit((f) => (f.width === width && f.narrow === narrow ? f : { width, narrow }));
    };
    measure();
    if (!column) return;
    const observer = new ResizeObserver(measure);
    observer.observe(anchor);
    observer.observe(column);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [anchor, open, preferred]);
  return fit;
}
