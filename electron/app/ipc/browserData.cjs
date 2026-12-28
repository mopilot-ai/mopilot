// IPC for what the built-in browser remembers (history, bookmarks): the address bar's suggestions and the bookmark star and menu.
const fs = require('node:fs');
const { prefixCodePoints } = require('../../../shared/textPrefix.mjs');
const { listOrRefuse } = require('../../platform/checkedStore.cjs');
const { allowLocalPage } = require('../../capabilities/browser/localPages.cjs');
const MAX_TEXT = 300;
const text = (v, max = MAX_TEXT) => (typeof v === 'string' ? prefixCodePoints(v, max) : '');
/** How much of a clicked page main reads to tell whether it needs its dev server: its scripts are near the top. */
const PAGE_HEAD = 256 * 1024;

/** The start of a local page, as text. */
function readHead(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(PAGE_HEAD);
    return buf.toString('utf8', 0, fs.readSync(fd, buf, 0, PAGE_HEAD, 0));
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{ data: ReturnType<typeof import('../../capabilities/browser/data.cjs').createBrowserData>, broadcastAll: (channel: string, payload?: any) => void }} deps
 */
function register(ipcMain, { data, broadcastAll }) {
  ipcMain.handle('browser:suggest', (_e, typed) => data.suggest(text(typed, 200)));
  ipcMain.handle('browser:removeHistory', (_e, url) => data.history().remove(text(url, 4096)));
  // a click on a local .html file: main allows that one address in a tab and answers it, or says the page needs its
  // dev server (capabilities/browser/localPages.cjs)
  ipcMain.handle('browser:allowLocalPage', (_e, file) => allowLocalPage(file, (f) => fs.statSync(f).isFile(), readHead));
  ipcMain.handle('browser:bookmarks', () => listOrRefuse(data.bookmarks()));
  ipcMain.handle('browser:bookmarked', (_e, url) => data.bookmarks().find(text(url, 4096)).length > 0);
  ipcMain.handle('browser:toggleBookmark', (_e, req) => {
    const out = data.bookmarks().toggle({ url: text(req?.url, 4096), title: text(req?.title) });
    if (out.ok) broadcastAll('browser:bookmarksChanged');
    return out;
  });
  ipcMain.handle('browser:removeBookmark', (_e, id) => {
    const removed = data.bookmarks().remove(text(id, 100));
    if (removed) broadcastAll('browser:bookmarksChanged');
    return removed;
  });
}

module.exports = { register, registeredBy: 'browser' };
