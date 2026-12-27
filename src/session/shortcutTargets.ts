// Where a window shortcut lands: a split key's terminal, the window's zoom, or the front browser page's own.
import { resolveShortcut, type Keybindings } from '../../shared/shortcuts.mjs';
import { zoomStep } from '../../shared/zoom.mjs';
import { platform } from '../lib/platform';
import { isEnabled } from '../lib/flags';
import { set as setState, get as getState } from '../store/core';

/** A terminal tab's split, close and focus actions (src/components/panels/TerminalSplit.tsx). */
const PANE_KEYS = /^(split-terminal-|move-terminal-pane-|close-terminal-pane$|(next|prev)-terminal-pane$)/;
/** A split key in a terminal no split tab holds (a sign-in, an install log) is the key's app action (⇧⌘D's environment action). */
export function paneKeyOwner<A extends { id: string }>(
  action: A | null | undefined,
  combo: string,
  keys: Keybindings,
  target: Element | null,
) {
  return action && PANE_KEYS.test(action.id) && !target?.closest('.term-split') ? resolveShortcut(combo, keys, 'app', platform) : action;
}
/** The window's zoom one step in (1), out (-1) or back to actual size (0); main applies it (electron/app/zoom.cjs). */
export const zoomWindow = (direction: number) =>
  setState((s) => ({ prefs: { ...s.prefs, zoomLevel: zoomStep(s.prefs.zoomLevel, direction) } }));

/** Whether the front pane tab's page zooms on its own: a main-owned view, as BrowserPanel decides. */
export function activePageZooms() {
  const s = getState();
  return !!s.paneTabs.find((t) => t.id === s.paneActive)?.browserView || isEnabled('shared.browser.viewTabs');
}
