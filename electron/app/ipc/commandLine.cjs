// IPC for Settings → General → Command line tool: its status, Install and Remove (electron/app/commandLine.cjs owns them).
/** @param {any} ipcMain @param {{ live: any }} deps */
function register(ipcMain, { live }) {
  const commandLine = () => {
    if (!live.commandLine) throw new Error('The command line is not ready yet.');
    return live.commandLine;
  };
  ipcMain.handle('cli:status', () => live.commandLine?.status() ?? null);
  ipcMain.handle('cli:install', () => commandLine().install());
  ipcMain.handle('cli:uninstall', () => commandLine().uninstall());
}

module.exports = { register };
