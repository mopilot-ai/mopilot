// IPC for Settings > Resources: what each agent, terminal and browser tab on this Mac costs, ending one, the app's own leftover folders and this Mac's free disk and memory pressure.
const fs = require('node:fs');
const path = require('node:path');
const pty = require('../../platform/pty.cjs');
const { createSampler, treeUsage } = require('../../platform/resourceUsage.cjs');
const { dirSize } = require('../../platform/worktreeStorage.cjs');
const { systemPressure } = require('../../platform/memoryPressure.cjs');
const { noteIgnored } = require('../../ignored.cjs');

/** A pty's key is `wc<window's webContents>:<the window's own id>` (pty.cjs register). */
const PTY_KEY = /^wc\d+:(.+)$/;

/** The pages of browser tabs: a `<webview>`, or a view main owns for a pane. */
function tabsOf(webContents, views) {
  return webContents.getAllWebContents().filter((wc) => !wc.isDestroyed() && (wc.getType() === 'webview' || !!views?.entryOf(wc)));
}

/** The app's own folders whose size the page shows. */
const folders = (app) => ({
  downloads: path.join(app.getPath('userData'), 'update-download'),
  logs: app.getPath('logs'),
});

/** This Mac's free disk and whether its memory pressure is critical; a disk that can't be read reports null. */
async function health({ app, statfs, pressure }) {
  /** @type {number | null} */
  let freeDisk = null;
  try {
    const s = await statfs(app.getPath('userData'));
    freeDisk = s.bavail * s.bsize;
  } catch (error) {
    noteIgnored('read the free disk space', error);
  }
  return { freeDisk, memoryCritical: (await pressure()) === 'critical' };
}

/**
 * @param {any} ipcMain
 * @param {any} deps main's shared IPC deps
 * @param {{ agents: { list: () => Promise<any[]>, end: (id: string, told: object) => Promise<boolean | object> }, sample?: ReturnType<typeof createSampler>,
 *   ptys?: Pick<typeof pty, 'list' | 'terminate'>, statfs?: (p: string) => Promise<any>, pressure?: () => Promise<string | null> }} o
 */
function register(ipcMain, deps, o) {
  const { app, webContents, live, shell } = deps;
  const ptys = o.ptys ?? pty;
  const sample = o.sample ?? createSampler();
  const statfs = o.statfs ?? ((p) => fs.promises.statfs(p));
  const pressure = o.pressure ?? (() => (deps.pressure ?? systemPressure()).level());

  ipcMain.handle('resources:sample', async () => {
    const [rows, agents] = await Promise.all([sample(), o.agents.list()]);
    const metrics = new Map(app.getAppMetrics().map((m) => [m.pid, m]));
    return {
      agents: agents.map(({ pids, end: _end, ...agent }) => ({ ...agent, usage: treeUsage(rows, pids) })),
      terminals: ptys.list().map((t) => ({
        key: t.key,
        id: PTY_KEY.exec(t.key)?.[1] ?? t.key,
        running: t.running,
        cwd: t.cwd,
        command: t.command,
        usage: treeUsage(rows, [t.pid]),
      })),
      tabs: tabsOf(webContents, live.paneViews).map((wc) => {
        const m = metrics.get(wc.getOSProcessId());
        return {
          pageId: wc.id,
          title: wc.getTitle() || wc.getURL(),
          usage: m ? { bytes: m.memory.workingSetSize * 1024, cpu: m.cpu.percentCPUUsage, processes: 1 } : null,
        };
      }),
    };
  });
  // `told`: what the page showed this End would cut off; a window that says nothing showed nothing
  ipcMain.handle('resources:endAgent', (_e, id, told) => o.agents.end(String(id), told ?? {}));
  ipcMain.handle('resources:endTerminal', (_e, key, toldRunning) => {
    const found = ptys.list().find((t) => t.key === String(key));
    // a command that started since the page read is not killed unasked: the answer is what runs now
    if (found?.running && !toldRunning) return { running: true, command: found.command };
    return ptys.terminate(String(key));
  });
  // read once per visit of the page; only the app's own folders are walked
  ipcMain.handle('resources:leftovers', async () => {
    const out = {};
    for (const [kind, dir] of Object.entries(folders(app))) out[kind] = (await dirSize(dir)).bytes;
    return out;
  });
  // false: there is no such folder to show
  ipcMain.handle('resources:reveal', async (_e, kind) => {
    const dir = folders(app)[String(kind)];
    if (!dir || !fs.existsSync(dir)) return false;
    const error = await shell.openPath(dir);
    if (error) throw new Error(error);
    return true;
  });
  ipcMain.handle('resources:health', () => health({ app, statfs, pressure }));
}

module.exports = { register, registeredBy: 'routes', health, tabsOf };
