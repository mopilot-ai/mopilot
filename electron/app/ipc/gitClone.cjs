// IPC for "Clone a repository": git:clone (key, what was typed, the folder to put it in), git:cloneStop, and git:cloneProgress to the window that asked (platform/gitClone.cjs).
const { cloneRepository, stopClone } = require('../../platform/gitClone.cjs');

/** @param {import('electron').IpcMain} ipcMain */
function register(ipcMain) {
  ipcMain.handle('git:clone', (e, key, source, parent) => {
    const id = String(key);
    // the window that waits for it closed: nobody would use the folder
    const closed = () => stopClone(id);
    e.sender.once('destroyed', closed);
    return cloneRepository({ key: id, source, parent }, (p) => {
      if (!e.sender.isDestroyed()) e.sender.send('git:cloneProgress', { key: id, ...p });
    }).finally(() => e.sender.removeListener('destroyed', closed));
  });
  ipcMain.handle('git:cloneStop', (_e, key) => stopClone(String(key)));
}

module.exports = { register };
