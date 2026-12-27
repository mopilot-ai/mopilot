// IPC for "Chrome tab" in the composer: asks the user for one of their open Chrome tabs (browser/chromeTabPick.cjs), and brings the window they asked from back once they picked.
const { createChromeTabPick } = require('../../capabilities/browser/chromeTabPick.cjs');
const { draftOf } = require('../../capabilities/browser/chromeTabDrafts.cjs');

/** Brings a window forward over Chrome, which the user picked the tab in. @param {any} app @param {any} window */
function comeForward(app, window) {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  app.focus({ steal: true });
}

/** Calls `gone` when the page that asked goes: its window closes, reloads or crashes. What it returns stops that. @param {any} sender @param {() => unknown} gone */
function onPageGone(sender, gone) {
  const moved = (/** @type {{ isMainFrame?: boolean, isSameDocument?: boolean }} */ e) =>
    void (e.isMainFrame && !e.isSameDocument && gone());
  const ends = Object.entries({ destroyed: gone, 'render-process-gone': gone, 'did-start-navigation': moved });
  for (const [name, heard] of ends) sender.on(name, heard);
  return () => ends.forEach(([name, heard]) => sender.off(name, heard));
}

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{ live: any, app: any, BrowserWindow: any }} deps live: main's Chrome service, controller and controller plans, once they start
 */
function register(ipcMain, { live, app, BrowserWindow }) {
  const picks = createChromeTabPick(live);
  const chatOf = (/** @type {unknown} */ id) => (typeof id === 'string' && id ? live.controller.chatOf(id) : null);
  ipcMain.handle('browser:pickChromeTab', async (e, id, kind) => {
    const chatId = chatOf(id);
    const draft = draftOf(e.sender.id);
    // a page that went shows no chip: the pick it waits for ends, before a tab joins the chat for nothing
    const stop = onPageGone(e.sender, () => picks.cancel(chatId ?? draft));
    try {
      const answer = await picks.pick(chatId, kind, draft);
      if (answer.tab) comeForward(app, BrowserWindow.fromWebContents(e.sender));
      return answer;
    } finally {
      stop();
    }
  });
  ipcMain.handle('browser:chromePickAtOnce', () => picks.atOnce());
  ipcMain.handle('browser:cancelChromePick', (e, id) => picks.cancel(chatOf(id) ?? draftOf(e.sender.id)));
  ipcMain.handle('browser:giveBackChromeTab', (_e, held) => typeof held === 'string' && picks.giveBack(held));
}

module.exports = { register, registeredBy: 'browser' };
