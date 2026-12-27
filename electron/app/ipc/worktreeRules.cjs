// IPC for Settings → Git's "Clean up worktrees by itself" (platform/worktreeRules.cjs judges, worktreeRulesRuns.cjs times and lists), wired to the live chats and windows.
const path = require('node:path');
const { ruleChats } = require('../worktreeRulesChats.cjs');
const { createRules } = require('../../platform/worktreeRules.cjs');
const { createLedger, createRuns } = require('../../platform/worktreeRulesRuns.cjs');
const { processFolders, batteryLow } = require('../../platform/worktreeRulesHost.cjs');
const { chatShownIn } = require('../../session/viewing.cjs');
const { adoptedInfo } = require('../../platform/worktreeAdopt.cjs');
const { git } = require('../../platform/gitRun.cjs');
const { addHook } = require('../../session/hookChain.cjs');
const { clock } = require('../../platform/ports/clock.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { saveMeta } = require('../../../shared/metaSave.mjs');

/** The person counts as away after this long without input. */
const AWAY_S = 60;

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {import('../../main.cjs').IpcDeps} deps
 */
function register(ipcMain, deps, { gitPlatform = require('../../platform/git.cjs'), power = () => require('electron').powerMonitor } = {}) {
  const { app, live, readState, broadcastAll, viewedBy, webContents, BrowserWindow } = deps;
  const ledger = createLedger(path.join(app.getPath('userData'), 'worktree-rules.json'));
  const { canonical } = gitPlatform;
  // ChatDeletion's memory ends with the process, while the deleted chat's record stays on disk: the ledger keeps it too
  addHook(live.chatDeletion, 'onDeleted', (/** @type {{ chatId: string, nativeKeys: string[] }} */ receipt) =>
    ledger.noteDeleted([receipt.chatId, ...receipt.nativeKeys]),
  );
  const isDeleted = (/** @type {string} */ id) => ledger.wasDeleted(id) || !!live.chats?.isDeleted(id);
  const rules = createRules({
    // no branch names: judging reads each one's own, and listing them all asks git once a worktree
    list: async (root) => gitPlatform.listWorktrees(root, true),
    git,
    remove: gitPlatform.removeWorktree,
    adopted: adoptedInfo,
    canonical,
    defaultBranch: async (repo) => {
      const { defaultBranchOf } = await import('../../../shared/gitBranchOps.mjs');
      // without an origin, the branch the project itself is on
      return (await defaultBranchOf(git, repo)) || (await git(['symbolic-ref', '--quiet', '--short', 'HEAD'], repo)).stdout.trim();
    },
    chats: (kept) =>
      ruleChats({
        live,
        kept,
        used: ledger.used,
        wasDeleted: ledger.wasDeleted,
        shown: (chatId) => chatShownIn(viewedBy, webContents, chatId),
      }),
    processes: processFolders,
    knownChats: ledger.knownChats,
    noteChats: ledger.noteChats,
    isDeleted,
    now: clock.now,
  });
  const prefs = () => readState()?.prefs;
  const runs = createRuns({
    rules,
    ledger,
    canonical,
    restorable: (p) => gitPlatform.restorePlace(p, prefs()?.worktreeRoot).error === undefined,
    settings: () => ({ root: gitPlatform.rootOf(prefs()?.worktreeRoot), rules: prefs()?.worktreeRules }),
    // no turn under way, and either no window of the app is in front or nobody is at the computer
    idle: () =>
      !live.controller?.state.all().some((id) => live.controller.state.get(id).turn === 'running') &&
      (!BrowserWindow.getFocusedWindow() || (power()?.getSystemIdleTime() ?? 0) >= AWAY_S),
    batteryLow: () => batteryLow(() => power()?.isOnBatteryPower() === true),
    // the project is noted on each chat first: without the holder folder its worktree could not be brought back
    ready: async (item) => {
      for (const id of item.chats)
        if (!live.chats.records.get(id)?.meta?.worktreeOf && !saveMeta(live.chats, id, { worktreeOf: item.repo }))
          throw new Error(`Couldn't note the project of chat ${id}`);
    },
    changed: () => broadcastAll('worktreeRules:changed'),
    now: clock.now,
    setTimer: (fn, ms) => clock.setTimeout(fn, ms).unref(),
    clearTimer: clock.clearTimeout,
  });
  live.worktreeRules = runs;
  // the worktree a deleted chat worked in is noted while its folder still reads (chats.cjs made the deletion just before)
  live.chatDeletion.beforeDelete = async (/** @type {string} */ chatId) => {
    try {
      const folder = await live.chatFolderOf?.(chatId);
      const info = folder ? gitPlatform.worktreeInfo(folder) : null;
      if (!info) return;
      ledger.noteChats(canonical(info.path), [chatId]);
      ledger.save();
    } catch (error) {
      noteIgnored("note a deleted chat's worktree", error);
    }
  };
  runs.start();
  app.on?.('will-quit', runs.stop);
  const paths = (/** @type {unknown} */ p) => (Array.isArray(p) ? p.filter((x) => typeof x === 'string') : []);
  ipcMain.handle('worktreeRules:preview', (_e, wanted) => runs.preview(wanted));
  ipcMain.handle('worktreeRules:run', (_e, wanted, only) => runs.run(wanted, paths(only)));
  ipcMain.handle('worktreeRules:log', () => ({ removals: runs.removals(), blocked: runs.blocked() }));
  ipcMain.handle('worktreeRules:cleaned', (_e, chatId) => (typeof chatId === 'string' ? runs.cleaned(chatId) : null));
}

module.exports = { register };
