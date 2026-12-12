// IPC for a project's environment config: the resolved source every window reads (env:resolve) and converting Conductor's to environment.toml (env:convert).
const path = require('node:path');
const { resolveEnvironment, convertToEnvironment } = require('../../platform/environmentSource.cjs');
const { scripts } = require('../../platform/worktreeScripts.cjs');
const { sparsePresets } = require('../../platform/worktreeSparse.cjs');

const isRoot = (root) => typeof root === 'string' && path.isAbsolute(root);

/** @param {import('electron').IpcMain} ipcMain */
function register(ipcMain) {
  // the same resolver main's own chat starts use (platform/chatStart.cjs), so a window never reads another answer
  ipcMain.handle('env:resolve', (_e, root) => {
    if (!isRoot(root)) throw new Error('invalid');
    return resolveEnvironment(root);
  });
  // only the script waiting for approval right now can be approved: a window can't allow some other text
  ipcMain.handle('env:approve', (_e, root, kind, hash) => {
    if (!isRoot(root) || (kind !== 'setup' && kind !== 'cleanup')) return false;
    return resolveEnvironment(root).pending?.[kind]?.hash === hash && scripts.approve(root, kind, hash);
  });
  ipcMain.handle('env:skippedSetup', (_e, dir) => (isRoot(dir) ? scripts.skippedRepo(dir) : null));
  ipcMain.handle('env:clearSkippedSetup', (_e, dir) => isRoot(dir) && scripts.clearSkipped(dir));
  ipcMain.handle('env:sparsePresets', (_e, root) => (isRoot(root) ? sparsePresets.list(root) : []));
  ipcMain.handle('env:sparseSave', (_e, root, draft) =>
    isRoot(root) && typeof draft?.name === 'string' ? sparsePresets.save(root, draft) : { ok: false, error: 'invalid' },
  );
  ipcMain.handle('env:sparseRemove', (_e, root, id) => isRoot(root) && typeof id === 'string' && sparsePresets.remove(root, id));
  ipcMain.handle('env:convert', (_e, root) => (isRoot(root) ? convertToEnvironment(root) : { ok: false, error: 'invalid' }));
}

module.exports = { register };
