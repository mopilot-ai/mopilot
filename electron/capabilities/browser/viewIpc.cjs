// The pane's IPC for its tabs' views (views.cjs).

/**
 * The pane's IPC for its tabs' views: browser:viewBind (paneId, req), browser:viewBounds (id, rect |
 * null), browser:viewNav (id, action, url?) and browser:viewClose (paneId). Push: browser:viewEvent.
 * @param {{ handle: (channel: string, fn: (...a: any[]) => any) => void }} ipcMain
 * @param {() => InstanceType<typeof import('./views.cjs').PaneViews> | null | undefined} views
 */
function registerViewIpc(ipcMain, views) {
  ipcMain.handle(
    'browser:viewBind',
    (e, paneId, req) => views()?.bind(paneId, e.sender, req && typeof req === 'object' ? req : {}) ?? null,
  );
  ipcMain.handle('browser:viewBounds', (e, id, rect) => !!views()?.show(id, e.sender, rect ?? null));
  ipcMain.handle('browser:viewNav', (e, id, action, url) => {
    const v = views();
    if (!v) throw new Error('This browser page is no longer available.');
    return v.nav(id, e.sender, action, url);
  });
  ipcMain.handle('browser:viewClose', (_e, paneId) => typeof paneId === 'string' && !!views()?.close(paneId));
}

module.exports = { registerViewIpc };
