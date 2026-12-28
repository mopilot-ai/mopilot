// IPC for named browser profiles (Settings → Browser → Profiles and the pane's profile button): list, create, rename, clear, delete, start over and a chat's choice. Push: browser:profilesChanged (preload).
const { clearBrowsingData } = require('../../capabilities/browser/clearData.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { userError } = require('../../../shared/userError.mjs');
const { UNREADABLE } = require('../../capabilities/browser/profiles.cjs');
const { partitionOf } = require('../../../shared/browserProfiles.mjs');

const GONE = { ok: false, message: 'That profile was deleted' };
/** A failure as it is said: the registry's own sentence, else a plain one for the system error. */
const said = (error) => (error?.message === UNREADABLE ? UNREADABLE : userError(error));

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{ wiring: () => any, live: any, webContents: { getAllWebContents(): any[] }, BrowserWindow: any,
 *           storage: () => any }} deps
 *   wiring: browserProfilesWiring.cjs; storage: the built-in browser's partitions (storage.cjs)
 */
function register(ipcMain, { wiring, live, webContents, BrowserWindow, storage }) {
  const profiles = () => wiring().profiles();
  const pagesOf = (ses) => webContents.getAllWebContents().filter((wc) => !wc.isDestroyed() && wc.session === ses);
  /** A write's answer: what the registry says, or why it could not be written. */
  const answer = (fn) => {
    try {
      return fn();
    } catch (error) {
      return { ok: false, message: said(error) };
    }
  };
  ipcMain.handle('browser:profiles', (_e, chatId) => {
    const supported = profiles().supported();
    try {
      return { supported, profiles: profiles().list(), uses: chatId ? profiles().uses(String(chatId)) : null };
    } catch (error) {
      return { supported, profiles: [], uses: null, error: said(error) };
    }
  });
  ipcMain.handle('browser:createProfile', (_e, name) => answer(() => profiles().create(name)));
  ipcMain.handle('browser:renameProfile', (_e, id, name) => answer(() => profiles().rename(String(id), name)));
  ipcMain.handle('browser:resetProfiles', () => answer(() => (profiles().reset(), { ok: true })));
  ipcMain.handle('browser:pickProfile', (_e, chatId, id) => answer(() => profiles().pickChat(chatId, id ?? null)));
  ipcMain.handle('browser:clearProfile', async (_e, id) => {
    try {
      if (!profiles().has(id)) return GONE;
      const ses = storage().session(partitionOf(id));
      await clearBrowsingData(ses, pagesOf(ses));
      await live.browserImporter?.().cleared(id);
      return { ok: true };
    } catch (error) {
      return { ok: false, message: said(error) };
    }
  });
  ipcMain.handle('browser:removeProfile', async (_e, id) => {
    try {
      if (!profiles().has(id)) return GONE;
      const partition = partitionOf(id);
      const ses = storage().session(partition);
      const pages = pagesOf(ses);
      if (pages.some((wc) => live.browserTabs?.acting(wc))) return { ok: false, message: 'An agent is using this profile. Stop it first.' };
      if (live.browserImporter?.().importingInto(id))
        return { ok: false, message: 'An import into this profile is running. Cancel it first.' };
      // out of the registry first: nothing new is made in it while its pages close and its data goes
      profiles().forget(id);
      for (const wc of pages) {
        if (live.paneViews?.close(wc)) continue;
        BrowserWindow.fromWebContents(wc)?.close();
      }
      for (const clear of ['clearStorageData', 'clearCache', 'clearAuthCache']) {
        // the next start removes the folder whatever happens here
        await ses[clear]().catch((error) => noteIgnored("clear a deleted browser profile's data", error));
      }
      storage().drop(partition);
      wiring().forget(id);
      return { ok: true };
    } catch (error) {
      return { ok: false, message: said(error) };
    }
  });
}

module.exports = { register, registeredBy: 'browser' };
