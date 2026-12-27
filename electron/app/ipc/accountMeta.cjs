// IPC for the names and pauses of saved logins (electron/identity/accountMeta.cjs) and the usage history kept beside them: every entry, one login's change (a removed login's notes and readings go in main, where it is removed). Every window is told when the notes or the history change. Only the two harnesses with saved logins have any.
const { accountMetaFor } = require('../../identity/accountMeta.cjs');
const { usageHistoryFor } = require('../../identity/usageHistory.cjs');
const { noteIgnored } = require('../../ignored.cjs');

const HARNESSES = new Set(['claude', 'codex']);

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {import('../../main.cjs').IpcDeps} deps
 */
function register(ipcMain, deps) {
  const userData = () => deps.app.getPath('userData');
  const meta = () => {
    const store = accountMetaFor(userData());
    store.onChange = (list) => deps.broadcastAll('accountMeta:changed', list);
    return store;
  };
  const history = () => {
    const store = usageHistoryFor(userData());
    store.onChange = (list) => deps.broadcastAll('usageHistory:changed', list);
    return store;
  };
  // wired now, so a change main makes before any window asks reaches every window too
  meta();
  history();
  /** @param {unknown} harness @param {unknown} id */
  const login = (harness, id) => {
    if (typeof harness !== 'string' || !HARNESSES.has(harness) || typeof id !== 'string' || !id) throw new Error('Unknown login');
    return /** @type {[string, string]} */ ([harness, id]);
  };
  ipcMain.handle('accountMeta:list', () => meta().list());
  ipcMain.handle('accountMeta:set', (_e, harness, id, patch) => {
    const [h, a] = login(harness, id);
    const p = patch && typeof patch === 'object' ? patch : {};
    try {
      return meta().set(h, a, {
        ...('name' in p ? { name: p.name } : {}),
        ...('paused' in p ? { paused: p.paused === true } : {}),
      });
    } catch (error) {
      // the window says why in a sentence of its own: never the path or the system's words
      noteIgnored('save the name or pause of a saved login', error);
      throw new Error("it couldn't be saved on this computer");
    }
  });
  ipcMain.handle('usageHistory:list', () => history().list());
}

module.exports = { register };
