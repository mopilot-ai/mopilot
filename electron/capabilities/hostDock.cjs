// While a chat holds the screen, MoPilot's window docks as a small always-on-top panel in the top-right corner (as Claude Desktop's does) instead of hiding, so approval cards stay answerable; it goes back to its place when control ends.

const { noteIgnored } = require('../ignored.cjs');

/** The docked panel's size and its margin from the screen's edge (Claude Desktop's 520 x 720 corner panel). */
const PANEL = { width: 520, height: 720, margin: 12 };

/**
 * The panel's place in a display's work area (below the menu bar, beside the Dock): its top-right corner, or another one.
 * @param {{ x: number, y: number, width: number, height: number }} area
 */
function panelBounds(area, { left = false, bottom = false } = {}) {
  const width = Math.min(PANEL.width, area.width - 2 * PANEL.margin);
  const height = Math.min(PANEL.height, area.height - 2 * PANEL.margin);
  return {
    x: left ? area.x + PANEL.margin : area.x + area.width - width - PANEL.margin,
    y: bottom ? area.y + area.height - height - PANEL.margin : area.y + PANEL.margin,
    width,
    height,
  };
}

const CORNERS = [{}, { left: true }, { bottom: true }, { left: true, bottom: true }];

const contains = (b, p) => p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;

/**
 * Moves the docked panel off the points a desktop action is about to touch: it sits above every app, so a click there
 * would land on MoPilot and be refused. False when it covers none of them, or no corner is clear of all of them.
 * @param {ReturnType<typeof dock>} saved
 * @param {{ x: number, y: number }[]} points global points
 */
function avoid({ w, area }, points) {
  if (!area || w.isDestroyed()) return false;
  const clear = (b) => !points.some((p) => contains(b, p));
  if (clear(w.getBounds())) return false;
  const next = CORNERS.map((corner) => panelBounds(area, corner)).find(clear);
  if (!next) return false;
  w.setBounds(next);
  return true;
}

/**
 * Docks `w` as the corner panel, showing the chat in control without taking the keyboard: above other windows, on
 * every Space and over full-screen apps, and kept out of screenshots. Returns what undock() needs to put it back.
 * @param {any} electron
 * @param {any} w
 * @param {string | null} chatId the chat holding the screen, opened in the panel
 */
function dock(electron, w, chatId) {
  const saved = {
    w,
    bounds: w.getBounds(),
    onTop: w.isAlwaysOnTop(),
    protected: typeof w.isContentProtected === 'function' ? w.isContentProtected() : false,
    // the app window's minimum size (760 wide) would keep it wider than the panel
    min: typeof w.getMinimumSize === 'function' ? w.getMinimumSize() : null,
    /** @type {{ x: number, y: number, width: number, height: number } | undefined} the work area it docked in */
    area: undefined,
  };
  // the page shows the chat alone while docked (src/lib/docked.ts), on the chat in control. Told first: the panes beside the chat
  // are hidden before the window is too narrow for them, so nothing that runs in their terminals is resized
  w.webContents?.send?.('app:command', 'docked', true);
  if (saved.min) w.setMinimumSize(PANEL.width - 2 * PANEL.margin, 320);
  const area = electron.screen?.getDisplayMatching?.(saved.bounds)?.workArea;
  if (area) w.setBounds(panelBounds(area));
  Object.assign(saved, { area });
  w.setAlwaysOnTop(true, 'floating');
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  w.setContentProtection(true);
  if (chatId) w.webContents?.send?.('app:command', 'open-chat', chatId);
  w.showInactive();
  return saved;
}

/** Puts a docked window back where and how it was. */
function undock(saved) {
  const { w } = saved;
  if (w.isDestroyed()) return;
  try {
    w.setVisibleOnAllWorkspaces(false);
    w.setAlwaysOnTop(saved.onTop);
    w.setContentProtection(saved.protected);
    if (saved.min) w.setMinimumSize(saved.min[0], saved.min[1]);
    w.setBounds(saved.bounds);
    // told once it has its room back: the panes beside the chat measure themselves as they show again
    w.webContents?.send?.('app:command', 'docked', false);
  } catch (error) {
    // the window may be closing; it opens at its own place next time
    noteIgnored('put the docked MoPilot window back', error);
  }
}

module.exports = { dock, undock, avoid, panelBounds, PANEL };
