// IPC for terminal chats (electron/terminal/chats.cjs, docs/terminal-chats.md): the agents offered in terminal mode, the
// terminals every window shares, and the pty each one runs in. Main owns them, so they outlive any window.
const path = require('node:path');
const fs = require('node:fs');
const pty = require('../../platform/pty.cjs');
const { TerminalStore } = require('../../harness/terminal/store.cjs');
const { TerminalChats } = require('../../harness/terminal/chats.cjs');
const { writeHookScripts } = require('../../harness/terminal/hooks.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { userError } = require('../../../shared/userError.mjs');
const { TERMINAL_PRESETS, userAgents } = require('../../../shared/terminalAgents.mjs');

/**
 * The agents a new terminal chat can run: each preset with whether its binary is on the login shell's PATH, and the
 * user's own commands (always offered: a command is the user's to vouch for).
 * @param {(bin: string) => string | null} which
 * @param {unknown} users prefs.terminalAgents
 */
function agentsOffered(which, users) {
  return [
    ...TERMINAL_PRESETS.map((p) => ({
      id: p.id,
      label: p.label,
      preset: true,
      command: p.bin,
      found: !!which(p.bin),
      hooks: p.hooks,
      resume: !!p.resume,
    })),
    ...userAgents(users).map((u) => ({
      id: u.id,
      label: u.label,
      preset: false,
      command: u.command,
      found: true,
      hooks: null,
      resume: false,
    })),
  ];
}

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {import('../../main.cjs').IpcDeps} deps
 */
function register(ipcMain, deps, o = {}) {
  const { app, live, readState, broadcastAll, shellEnv } = deps;
  const userData = app.getPath('userData');
  /** @type {{ sh: string, ps1: string } | null} */
  let scripts = null;
  const chats = new TerminalChats({
    store: o.store ?? new TerminalStore(path.join(userData, 'terminal-chats')),
    pty: o.pty ?? pty,
    scripts: () => (scripts ??= writeHookScripts(fs, path.join(userData, 'terminal-hooks'))),
    users: () => readState()?.prefs?.terminalAgents,
    shell: () => pty.loginShell(),
    broadcast: broadcastAll,
    notify: (kind, chatId, opts) => live.notifier?.notify(kind, chatId, opts),
    viewing: (chatId) => !!live.controller?.viewing?.(chatId),
    // patchMeta-changes: unread is set only for a chat no focused window shows
    markUnread: (chatId) => {
      try {
        live.chats?.patchMeta(chatId, { unread: true });
      } catch (error) {
        noteIgnored('mark a finished terminal chat unread', error);
      }
    },
  });
  live.terminalChats = chats;
  ipcMain.handle('terminalChats:agents', () => agentsOffered((b) => shellEnv.which(b), readState()?.prefs?.terminalAgents));
  ipcMain.handle('terminalChats:list', () => chats.list());
  // a window names only the folder: which chat a terminal belongs to and what it resumes are main's to decide
  ipcMain.handle('terminalChats:create', (_e, key, opts) => {
    try {
      const cwd = typeof opts?.cwd === 'string' ? opts.cwd : '';
      if (!path.isAbsolute(cwd) || !fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory())
        return { ok: false, error: 'That folder is not there any more.' };
      return { ok: true, view: chats.create(String(key), { cwd }) };
    } catch (error) {
      return { ok: false, error: userError(error) };
    }
  });
  ipcMain.handle('terminalChats:start', (_e, key, size) => chats.start(String(key), size ?? {}));
  ipcMain.handle('terminalChats:attach', (_e, key) => chats.attach(String(key)));
  ipcMain.on('terminalChats:write', (_e, key, data) => chats.write(String(key), data));
  ipcMain.on('terminalChats:resize', (_e, key, cols, rows) => chats.resize(String(key), cols, rows));
  ipcMain.handle('terminalChats:stop', (_e, key) => chats.stop(String(key)));
  ipcMain.handle('terminalChats:rename', (_e, key, title) => chats.rename(String(key), String(title ?? '')));
  return chats;
}

module.exports = { register, agentsOffered };
