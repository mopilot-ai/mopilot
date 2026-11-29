// IPC for Jira (electron/platform/jiraSource.cjs): connecting with the user's own site and token, kept encrypted in main; the Jira tools reach the connection through startSource.cjs.
const path = require('node:path');
const { createJira } = require('../../platform/jiraSource.cjs');
const { setJira } = require('../../platform/startSource.cjs');

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{ app: { getPath(name: string): string } }} deps
 * @param {{ safeStorage?: any, fetch?: any }} [o] for tests
 */
function register(ipcMain, { app }, { safeStorage, fetch } = {}) {
  const jira = createJira({
    dir: path.join(app.getPath('userData'), 'jira'),
    safe: safeStorage ?? require('electron').safeStorage,
    ...(fetch ? { fetch } : {}),
  });
  setJira(jira);
  ipcMain.handle('jira:status', () => jira.status());
  ipcMain.handle('jira:connect', (_e, site, email, token) => jira.connect(site, email, token));
  ipcMain.handle('jira:disconnect', () => jira.disconnect());
  // the issue a new chat starts from, read again with its text just before the chat starts
  ipcMain.handle('jira:issue', (_e, link) => jira.find(link, { withText: true }));
}

module.exports = { register };
