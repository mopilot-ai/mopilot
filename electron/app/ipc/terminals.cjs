// IPC for the terminal panel's restore (electron/platform/terminalRestore.cjs): userData/terminal-restore.json, written at quit.
const path = require('node:path');
const terminalRestore = require('../../platform/terminalRestore.cjs');

function register(ipcMain, { app }) {
  const store = terminalRestore.createTerminalRestore({ file: path.join(app.getPath('userData'), 'terminal-restore.json') });
  // windows still send their last tabs while they close for the quit: what they sent is written at will-quit
  app.on('will-quit', () => store.flush());
  terminalRestore.register(ipcMain, store);
  return store;
}

module.exports = { register };
