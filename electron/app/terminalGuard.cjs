// Closing a window, or quitting, ends the commands its terminals run: asked once, and Cancel keeps them. Never for an exit
// the exit gate already let through (a restart to update has its own question) or with Confirm before quitting set to never.

/** The line a terminal tab's close asks too (src/lib/terminalClose.ts). */
const QUESTION = 'A command is still running in this terminal. Close it anyway?';

/**
 * @param {object} o
 * @param {Pick<Electron.Dialog, 'showMessageBoxSync'>} o.dialog
 * @param {{ runningIn: (windowId?: number) => boolean }} o.pty
 * @param {() => boolean} o.leaving an exit is already under way
 * @param {() => string | undefined} o.confirmClose Settings, General, Confirm before quitting
 */
function createTerminalGuard({ dialog, pty, leaving, confirmClose }) {
  const mayEnd = (windowId, win) => {
    if (leaving() || confirmClose() === 'never' || !pty.runningIn(windowId)) return true;
    const options = { type: /** @type {const} */ ('question'), message: QUESTION, buttons: ['Close', 'Cancel'], defaultId: 1, cancelId: 1 };
    return (win ? dialog.showMessageBoxSync(win, options) : dialog.showMessageBoxSync(options)) === 0;
  };
  return {
    /** @param {Electron.BrowserWindow} win */
    watch(win) {
      const { id } = win.webContents;
      win.on('close', (event) => {
        if (!mayEnd(id, win)) event.preventDefault();
      });
    },
    mayQuit: () => mayEnd(undefined),
  };
}

module.exports = { createTerminalGuard, QUESTION };
