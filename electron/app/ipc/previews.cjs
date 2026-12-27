// IPC for the session rail's Servers section: a chat's dev-preview servers (electron/capabilities/browser/devPreview) and the
// ones found among the processes it started (../chatServersWiring.cjs), stopping
// one, and previews:changed to the windows when one starts, becomes ready, exits or is stopped (by the rail or an agent). The window opens a page in its own pane.
const { addHook } = require('../../session/hookChain.cjs');
const { createChatServersWiring } = require('../chatServersWiring.cjs');

/** What the rail shows of a server: never its process, output or launch details. */
const view = (s) => ({
  id: s.id,
  name: s.name ?? null,
  url: s.url ?? null,
  port: s.port ?? null,
  status: s.status,
  live: !!s.live,
});

/** A server found by looking, as a row like the others; one a person started in a terminal asks before it stops. */
const scannedView = (s) => ({
  id: s.id,
  name: s.name,
  url: `http://localhost:${s.port}`,
  port: s.port,
  status: 'ready',
  live: true,
  ...(s.terminal && { ask: true }),
  ...(s.stopping && { stopping: true }),
});

/**
 * @param {Pick<import('electron').IpcMain, 'handle'>} ipcMain
 * @param {{ live: { devPreviews?: any }, broadcastAll: (channel: string, ...args: any[]) => void, viewedBy?: Map<number, any> }} deps
 */
function register(ipcMain, { live, broadcastAll, viewedBy }, servers = createChatServersWiring) {
  const scanned = servers({ live, broadcastAll, viewedBy });
  const watched = new WeakSet();
  // the registry exists once previews are wired; watch it the first time a window asks
  const previews = () => {
    const p = live.devPreviews ?? null;
    if (p && !watched.has(p)) {
      watched.add(p);
      const changed = (s) => broadcastAll('previews:changed', { chatId: s.chatId });
      addHook(p, 'onChange', changed);
      addHook(p, 'onReady', changed);
      addHook(p, 'onExit', changed);
    }
    return p;
  };
  ipcMain.handle('previews:list', (_e, chatId) => {
    if (typeof chatId !== 'string') return [];
    const own = previews()?.list(chatId) ?? [];
    // the same server never shows twice: the preview tool's row stands for its port
    const ports = new Set(own.filter((s) => s.live).map((s) => s.port));
    return [
      ...own.map(view),
      ...scanned
        .list(chatId)
        .filter((s) => !ports.has(s.port))
        .map(scannedView),
    ];
  });
  ipcMain.handle('previews:stop', (_e, chatId, id) => {
    if (typeof chatId === 'string' && String(id).startsWith('scan:')) return scanned.stop(chatId, String(id));
    const p = previews();
    // one already gone (a second click, another window's stop) has nothing left to stop
    if (!p || typeof chatId !== 'string' || !p.list(chatId).some((s) => s.id === String(id))) return false;
    p.stop(chatId, String(id));
    return true;
  });
}

module.exports = { register, view, scannedView };
