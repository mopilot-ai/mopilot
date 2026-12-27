// The turn trace in main (#3571, G5): one TurnTraces for the built-in browser's tools, on while the shared.browser.turnTrace flag and the user's "Record turn replays" setting are both on, saving into each chat's browser-traces folder, ending with each chat's turn, and listed to the window for the Replay on a turn (browser:turnTraces), kept while a window shows one (browser:watchTrace), saved as a GIF (browser:saveTraceGif) and all deleted (browser:deleteTraces).
const path = require('node:path');
const { fs } = require('../platform/ports/fs.cjs');
const { TurnTraces } = require('../capabilities/browser/devtools/turnTrace.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { chatFolder } = require('../capabilities/browser/chatFolders.cjs');
const { saveTraceGif } = require('../capabilities/browser/devtools/traceGif.cjs');

/**
 * @param {{ ipcMain: { handle: (channel: string, fn: (...a: any[]) => any) => void }, hostTabs: any, dir: string,
 *           isFlagEnabled: (key: string) => boolean, readState: () => any,
 *           browserGrants: { riskOf: (url: string) => { level: string, credentials?: boolean } },
 *           broadcastAll: (channel: string, payload: unknown) => void, electron: { app: any, dialog: any, BrowserWindow: any, nativeImage: any } }} o
 *   electron: what Electron gives, for Save as GIF (where to save it, and the frames' decoding)
 *   hostTabs: the chats' tabs by Host: this Mac's (`local`) page gates feed the trace (hostPageGates.cjs), and it tells every chat's turn end;
 *   dir: the browser's data folder, where each chat's browser-traces folder is (chatFolders.cjs)
 */
function createTurnTraces({
  ipcMain,
  hostTabs,
  dir,
  isFlagEnabled,
  readState,
  browserGrants,
  broadcastAll,
  electron: { app, dialog, BrowserWindow, nativeImage },
}) {
  const images = { fromBuffer: (/** @type {Buffer} */ buf) => nativeImage.createFromBuffer(buf) };
  // asks where in the window that shows the Replay (nowhere in a window-less call), starting in Downloads
  const pickFile = async (/** @type {any} */ e, /** @type {string} */ name) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const options = { defaultPath: path.join(app.getPath('downloads'), name), filters: [{ name: 'GIF', extensions: ['gif'] }] };
    const r = await (win ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options));
    return r.canceled ? null : r.filePath;
  };
  const on = () => {
    if (!isFlagEnabled('shared.browser.turnTrace')) return false;
    try {
      return readState().prefs?.browserTurnTrace === true;
    } catch (error) {
      noteIgnored('read whether turn replays are on', error);
      return false;
    }
  };
  const traces = new TurnTraces({
    enabled: on,
    root: (chatId) => chatFolder(dir, 'browser-traces', chatId),
    base: path.dirname(chatFolder(dir, 'browser-traces', 'x')),
    // each frame is a file of its own: a tab resized mid-turn needs no re-encoding
    riskOf: (url) => browserGrants.riskOf(url),
    onSaved: (chatId, summary) => broadcastAll('browser:traceSaved', { chatId, ...summary }),
  });
  hostTabs.local.traces = traces;
  hostTabs.onTurnEnd((/** @type {string} */ chatId) => void traces.endTurn(chatId));
  ipcMain.handle('browser:turnTraces', (_e, /** @type {unknown} */ chatId) =>
    typeof chatId === 'string' && chatId ? traces.list(chatId) : [],
  );
  // the Replay a window shows keeps its trace from being deleted for age or size (until it closes it, or the window goes)
  /** @type {Set<string>} windows whose destroyed listener is set (one each, however many Replays they open) */
  const listening = new Set();
  ipcMain.handle('browser:watchTrace', (e, /** @type {unknown} */ chatId, /** @type {unknown} */ id) => {
    const owner = String(e?.sender?.id ?? 'window');
    traces.watch(owner, typeof chatId === 'string' ? chatId : '', typeof id === 'string' ? id : null);
    if (id && !listening.has(owner)) {
      listening.add(owner);
      e?.sender?.once?.('destroyed', () => {
        listening.delete(owner);
        traces.watch(owner, '', null);
      });
    }
  });
  // Save as GIF: the trace's frames, through the GIF recorder's encoder, into the file the user picks (nothing when they cancel)
  ipcMain.handle('browser:saveTraceGif', async (e, /** @type {unknown} */ chatId, /** @type {unknown} */ id) => {
    if (typeof chatId !== 'string' || !chatId || typeof id !== 'string') throw new Error('No such replay.');
    const saved = await traces.holding(chatId, id, async (traceDir) => {
      if (!fs.existsSync(path.join(traceDir, 'trace.json'))) return undefined;
      const file = await pickFile(e, `replay-${id}.gif`);
      return file ? saveTraceGif({ images, dir: traceDir, file }) : null;
    });
    if (saved === undefined) throw new Error('No such replay.');
    return saved;
  });
  // Delete all replays: every saved trace but the one being recorded (or shown, or being saved as a GIF); windows drop what they listed
  ipcMain.handle('browser:deleteTraces', async () => {
    const r = await traces.deleteAll();
    if (r.deleted) broadcastAll('browser:tracesDeleted', null);
    return r;
  });
  return traces;
}

module.exports = { createTurnTraces };
