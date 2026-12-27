// IPC for Settings → General → Command line tool: its status, Install and Remove (electron/app/commandLine.cjs owns them), answered only to the app's own windows.
/** @param {any} ipcMain @param {{ live: any }} deps */
function register(ipcMain, { live }) {
  const commandLine = () => {
    if (!live.commandLine) throw new Error('The command line is not ready yet.');
    return live.commandLine;
  };
  // only the app's own windows, as for peer messages: a page in the browser pane or any other sender may not install or remove the command
  const appWindow = (/** @type {any} */ event) => {
    if (!live.peerRuntime?.referenceWindow(event)) throw new Error('Unknown app window');
  };
  ipcMain.handle('cli:status', (event) => (appWindow(event), live.commandLine?.status() ?? null));
  ipcMain.handle('cli:install', (event) => (appWindow(event), commandLine().install()));
  ipcMain.handle('cli:uninstall', (event) => (appWindow(event), commandLine().uninstall()));
}

module.exports = { register };
