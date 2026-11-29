// IPC for the code hosts MoPilot reaches with the user's own token (Bitbucket, and the others with a `connection`): their kinds, the connected accounts as last four characters, connecting after the host checks the token, and disconnecting. Tokens stay encrypted in main.
const path = require('node:path');
const { createTokenStore, setTokenStore } = require('../../platform/codeHost/tokens.cjs');
const { createConnections } = require('../../platform/codeHost/connections.cjs');

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{ app: { getPath(name: string): string } }} deps
 * @param {{ safeStorage?: any }} [o] for tests
 */
function register(ipcMain, { app }, { safeStorage } = {}) {
  const store = createTokenStore({
    dir: path.join(app.getPath('userData'), 'code-hosts'),
    safe: safeStorage ?? require('electron').safeStorage,
  });
  setTokenStore(store);
  const connections = createConnections(store);
  ipcMain.handle('codeHosts:kinds', () => connections.kinds());
  ipcMain.handle('codeHosts:list', () => connections.list());
  ipcMain.handle('codeHosts:connect', (_e, input) => connections.connect(input));
  ipcMain.handle('codeHosts:disconnect', (_e, key) => connections.disconnect(key));
}

module.exports = { register };
