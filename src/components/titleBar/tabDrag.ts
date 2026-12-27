// Dragging a side pane tab to another place among its own group (pinned, others), with a line that shows the place.

import { startPressDrag, type DragPress } from '../../lib/pressDrag';
import { reorderPaneTab } from '../../store/paneTabPins';

/** Starts a drag from a press on a tab; a press on its close button or rename field is theirs. */
export function startTabDrag(press: DragPress & { target: EventTarget | null }, id: string): (() => void) | null {
  const at = press.target as Element;
  if (at.closest('button, input')) return null;
  const tab = at.closest<HTMLElement>('[data-pane-tab]')!;
  const line = document.createElement('div');
  line.className = 'tb-tab-drop-line';
  let place: { anchor: string; after: boolean } | null = null;
  return startPressDrag(
    press,
    (x) => {
      const group = [...tab.parentElement!.querySelectorAll<HTMLElement>(':scope > [data-pane-tab]')].filter(
        (other) => other !== tab && other.dataset.pinned === tab.dataset.pinned,
      );
      const before = group.find((other) => {
        const r = other.getBoundingClientRect();
        return x < r.left + r.width / 2;
      });
      const anchor = before ?? group.at(-1);
      if (!anchor) return;
      place = { anchor: anchor.dataset.paneTab!, after: !before };
      const r = anchor.getBoundingClientRect();
      Object.assign(line.style, { left: `${before ? r.left - 2 : r.right + 2}px`, top: `${r.top}px`, height: `${r.height}px` });
      if (!line.isConnected) document.body.append(line);
    },
    (dropped) => {
      line.remove();
      if (dropped && place) reorderPaneTab(id, place.anchor, place.after);
    },
  );
}
