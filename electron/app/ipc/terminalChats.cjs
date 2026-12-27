// IPC for terminal chats (electron/terminal/chats.cjs, docs/terminal-chats.md): the agents offered in terminal mode, the
// terminals every window shares, and the pty each one runs in. Main owns them, so they outlive any window.
const path = require('node:path');
const fs = require('node:fs');
const pty = require('../../platform/pty.cjs');
const { TerminalStore } = require('../../harness/terminal/store.cjs');
const { TerminalChats } = require('../../harness/terminal/chats.cjs');
const { claudeSessionExists, codexSessionExists } = require('../../harness/terminal/sessions.cjs');
const { oldAccount, restartOnAccount } = require('../../harness/terminal/accountRestart.cjs');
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

/** What of the Claude Code CLI's environment is its account: the config folder it signed in with, and the key or gateway it bills. */
const CLAUDE_ACCOUNT_ENV = /^(CLAUDE_CONFIG_DIR|ANTHROPIC_(API_KEY|AUTH_TOKEN|BASE_URL)|CLAUDE_CODE_USE_[A-Z0-9_]+)$/;

/**
 * What each terminal agent MoPilot also runs as a chat takes from the account picked in MoPilot: `env` puts the agent on
 * it, the same one a chat on that harness runs with (Claude Code: its config folder, and the key or gateway it bills;
 * Codex: the picked login's CODEX_HOME), and `has` asks whether the agent's own record of a session is under that
 * environment. Other agents have no MoPilot account and sign in on their own.
 * @type {Record<string, { env: (from: AccountSources) => Record<string, string>, has: (env: Record<string, string>, id: string) => boolean }>}
 */
const ACCOUNTS = {
  claude: {
    env: (from) => {
      /** @type {Record<string, string>} */
      const env = {};
      for (const [k, v] of Object.entries(from.claudeEnv())) if (CLAUDE_ACCOUNT_ENV.test(k) && v != null) env[k] = v;
      return env;
    },
    has: (env, id) => claudeSessionExists(env.CLAUDE_CONFIG_DIR, id),
  },
  codex: {
    env: (from) => {
      /** @type {Record<string, string>} */
      const env = {};
      const home = from.codexHome();
      if (home) env.CODEX_HOME = home;
      return env;
    },
    has: (env, id) => codexSessionExists(env.CODEX_HOME, id),
  },
};

/** @typedef {{ claudeEnv: () => Record<string, string | undefined>, codexHome: () => string | null }} AccountSources */

/** The environment that puts a terminal agent on the account picked for it. @param {string} agent @param {AccountSources} from @returns {Record<string, string>} */
const accountEnv = (agent, from) => (Object.hasOwn(ACCOUNTS, agent) ? ACCOUNTS[agent].env(from) : {});

/** Whether the agent still has a conversation under `id`, in the folder its account runs with. @param {string} agent @param {string} id @param {AccountSources} from */
const sessionExists = (agent, id, from) => Object.hasOwn(ACCOUNTS, agent) && ACCOUNTS[agent].has(ACCOUNTS[agent].env(from), id);

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {import('../../main.cjs').IpcDeps} deps
 */
function register(ipcMain, deps, o = {}) {
  const { app, live, readState, broadcastAll, shellEnv } = deps;
  const userData = app.getPath('userData');
  /** @type {{ sh: string, ps1: string } | null} */
  let scripts = null;
  const from = {
    claudeEnv: () => deps.claude.cleanEnv(),
    codexHome: () => {
      const pool = live.accounts;
      const a = pool?.active();
      return pool && a ? pool.home(a) : null;
    },
  };
  const chats = new TerminalChats({
    store: o.store ?? new TerminalStore(path.join(userData, 'terminal-chats')),
    pty: o.pty ?? pty,
    scripts: () => (scripts ??= writeHookScripts(fs, path.join(userData, 'terminal-hooks'))),
    users: () => readState()?.prefs?.terminalAgents,
    shell: () => pty.loginShell(),
    env: (agent) => accountEnv(agent, from),
    // a session is resumed only if the agent's own record of it is in the folder it will run with
    resumable: (agent, id) => sessionExists(agent, id, from),
    broadcast: (channel, data) => {
      if (channel === 'terminalChats:state') live.attention?.onTerminal(/** @type {any} */ (data));
      broadcastAll(channel, data);
    },
    notify: (kind, chatId, opts) => live.notifier?.notify(kind, chatId, opts),
    // "Prevent sleep: While agents work" counts a terminal's turns too
    onWork: (died) => live.alwaysOn?.turnsChanged(died),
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
  /** A machine a window names for a terminal chat: an ssh destination with no spaces or option-like start (as Settings takes one), and an absolute folder there or none. @param {any} m */
  const machineOk = (m) =>
    typeof m?.name === 'string' &&
    typeof m.target === 'string' &&
    /^[\w.@:-]+$/.test(m.target) &&
    !m.target.startsWith('-') &&
    typeof m.folder === 'string' &&
    (m.folder === '' || m.folder.startsWith('/'));
  ipcMain.handle('terminalChats:list', () => chats.list());
  // a window names only the folder: which chat a terminal belongs to and what it resumes are main's to decide
  ipcMain.handle('terminalChats:create', (_e, key, opts) => {
    try {
      const cwd = typeof opts?.cwd === 'string' ? opts.cwd : '';
      if (!path.isAbsolute(cwd) || !fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory())
        return { ok: false, error: 'That folder is not there any more.' };
      // a machine picked for the chat: its ssh destination and the folder there, as the window read them from the machine's row
      const m = opts?.machine;
      if (m != null && !machineOk(m)) return { ok: false, error: 'That machine cannot run a terminal chat.' };
      return {
        ok: true,
        view: chats.create(String(key), { cwd, ...(m ? { machine: { name: m.name, target: m.target, folder: m.folder } } : {}) }),
      };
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
  ipcMain.handle('terminalChats:oldAccount', (_e, agent) => oldAccount(chats, String(agent)));
  ipcMain.handle('terminalChats:restartOnAccount', (_e, agent) => restartOnAccount(chats, String(agent)));
  return chats;
}

module.exports = { register, agentsOffered, accountEnv };
