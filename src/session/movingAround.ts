// The mouse's back and forward buttons and the Mac's swipe, run through the app's own Back and Forward.
import { goBack, goForward } from '../store/panes';
import { shortcutsBlocked } from '../lib/shortcutFocus';

/** Buttons 3 and 4. A web page in the browser pane is its own document, so its presses never arrive here. */
export function mouseHistoryButtons() {
  const button = (e: MouseEvent) => (e.button === 3 ? goBack : e.button === 4 ? goForward : null);
  // the press is taken too, so the window never navigates on its own for the same press
  const down = (e: MouseEvent) => {
    if (button(e)) e.preventDefault();
  };
  const up = (e: MouseEvent) => {
    const go = button(e);
    if (!go) return;
    e.preventDefault();
    if (e.target instanceof Element && e.target.closest('.browser-pane')) return;
    if (!shortcutsBlocked()) go();
  };
  window.addEventListener('mousedown', down);
  window.addEventListener('mouseup', up);
  return () => {
    window.removeEventListener('mousedown', down);
    window.removeEventListener('mouseup', up);
  };
}

/**
 * The window's swipe (electron/app/windows.cjs), with the pointer's place in the page's CSS pixels: a browser page's
 * native view gives no :hover, so the pane under that point is looked up. Over a pane it turns that page's history.
 */
export function swipeHistory(arg: unknown) {
  const { direction, x, y } = (arg ?? {}) as { direction?: unknown; x?: number; y?: number };
  const back = direction === 'left';
  if ((!back && direction !== 'right') || shortcutsBlocked()) return;
  const pane = document.elementFromPoint(x!, y!)?.closest<HTMLElement>('.browser-pane');
  if (pane)
    return void window.dispatchEvent(
      new CustomEvent('workspace-shortcut', {
        detail: { id: back ? 'browser-back' : 'browser-forward', paneId: pane.dataset.paneId },
      }),
    );
  return back ? goBack() : goForward();
}
