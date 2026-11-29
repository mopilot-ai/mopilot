// IPC for the Files pane editor's language servers (electron/platform/lsp/manager.cjs): a window opens one for a folder and language, passes its messages both ways, and every one it started stops when it closes or reloads.
'use strict';
const path = require('node:path');
const { spawn } = require('node:child_process');
const { fs } = require('../../platform/ports/fs.cjs');
const shellEnv = require('../../platform/env.cjs');
const { resolveTool } = require('../../platform/userTools.cjs');
const { spawnGroup, killTree, endGroup } = require('../../platform/winbin.cjs');
const { createLspManager } = require('../../platform/lsp/manager.cjs');

/** A folder a server may start in: an absolute path to a directory on this machine. */
function isFolder(root) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) return false;
  try {
    return fs.statSync(root).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The server's executable: the first of `commands` found the way the user's terminal finds it (never installed), and
 * only by an absolute path: a relative PATH entry (`node_modules/.bin`) would name a file of the project.
 */
function serverPath(commands, find = resolveTool) {
  const found = find(commands)?.path;
  return found && path.isAbsolute(found) ? found : null;
}

/**
 * The server's environment: the user's, with Go kept to its installed toolchain unless the user chose otherwise (a
 * project's go.mod may name one to download and run), and on Windows no program found in the project's folder before
 * PATH (cmd.exe looks there first for the node an npm shim runs).
 */
function serverEnv(base = shellEnv.childEnv()) {
  return { ...base, GOTOOLCHAIN: base.GOTOOLCHAIN || 'local', NoDefaultCurrentDirectoryInExePath: '1' };
}

/**
 * Signals a server to end now: its whole process group on POSIX (what it started too), else the process itself.
 * Synchronous, so it is sent even when the app exits next (a window closing at quit, then will-quit).
 * @param {{ pid?: number, group?: boolean, exitCode?: number | null, signalCode?: string | null, kill?: (s?: string) => boolean }} proc
 */
function signalNow(proc, kill = process.kill.bind(process)) {
  if (!proc.pid || proc.exitCode != null || proc.signalCode != null) return;
  try {
    kill(proc.group && process.platform !== 'win32' ? -proc.pid : proc.pid, 'SIGTERM');
  } catch {
    // the group is gone already (ESRCH): the process itself, if it is still there
    proc.kill?.('SIGTERM');
  }
}

/**
 * Stops a server: the signal at once (killTree's own waits on a process-table read, and the app may exit first), then
 * killTree to reach what it left behind and force what ignores the signal.
 */
function stopServer(proc) {
  signalNow(/** @type {any} */ (proc));
  void killTree(/** @type {any} */ (proc));
}

/**
 * Starts a server in its own process group (so a stop ends what it started too), in `cwd`, with serverEnv. One that
 * exits on its own (a crash) has what it left running in its group ended too.
 */
function startServer(bin, args, cwd) {
  const proc = spawnGroup(spawn, bin, args, { cwd, env: serverEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
  proc.once('exit', () => void endGroup(proc));
  return proc;
}

/**
 * @param {Pick<import('electron').IpcMain, 'handle' | 'on'>} ipcMain
 * @param {{ app?: { on(event: 'will-quit', cb: () => void): unknown } }} deps
 * @param {{ resolve?: (commands: string[]) => string | null, start?: (bin: string, args: string[], cwd: string) => any, stop?: (proc: any) => void, folder?: (root: unknown) => boolean }} [io]
 */
function register(ipcMain, deps, io = {}) {
  /** @type {Map<number, import('electron').WebContents>} */
  const windows = new Map();
  /** each window's page load (the renderer's own id for it): a reload's servers start over */
  /** @type {Map<number, string>} */
  const loads = new Map();
  const toWindow = (owner, channel, ...args) => {
    const sender = windows.get(owner);
    if (sender && !sender.isDestroyed()) sender.send(channel, ...args);
  };
  const manager = createLspManager({
    resolve: io.resolve ?? serverPath,
    start: io.start ?? startServer,
    stop: io.stop ?? stopServer,
    deliver: (owner, id, json) => toWindow(owner, 'lsp:message', id, json),
    ended: (owner, id, message) => toWindow(owner, 'lsp:ended', id, message),
  });
  const folder = io.folder ?? isFolder;
  // no server outlives the app, whatever its windows' teardown managed (each stop signals at once)
  deps?.app?.on('will-quit', () => manager.closeAll());
  ipcMain.handle('lsp:open', (e, load, root, lang) => {
    if (typeof load !== 'string' || !folder(root) || typeof lang !== 'string') return { ok: false, reason: 'unsupported' };
    const owner = e.sender.id;
    if (!windows.has(owner)) {
      windows.set(owner, e.sender);
      // a closed window's servers stop with it; so do a reloaded or crashed page's (a page that opens none again
      // would otherwise leave them running)
      e.sender.once('destroyed', () => {
        windows.delete(owner);
        loads.delete(owner);
        manager.closeOwner(owner);
      });
      const restart = () => {
        loads.delete(owner);
        manager.closeOwner(owner);
      };
      e.sender.on('did-navigate', restart);
      e.sender.on('render-process-gone', restart);
    }
    // a reloaded page knows nothing of the servers the last one started (they were initialized by it): they stop
    if (loads.has(owner) && loads.get(owner) !== load) manager.closeOwner(owner);
    loads.set(owner, load);
    return manager.open({ owner, root, lang });
  });
  ipcMain.on('lsp:send', (e, id, json) => void manager.send(e.sender.id, id, json));
  ipcMain.handle('lsp:close', (e, id) => manager.close(e.sender.id, id));
  return manager;
}

module.exports = { register, isFolder, serverPath, serverEnv, startServer, signalNow, stopServer };
