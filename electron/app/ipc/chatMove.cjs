// IPC for moving a chat to another project: what a window is told before the click, and the move (electron/session/chatMove.cjs), whose record of the folder follows the chat to a machine and back.
'use strict';
const { createChatMove, copiers } = require('../../session/chatMove.cjs');
const pty = require('../../platform/pty.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { addGuard, addHook } = require('../../session/hookChain.cjs');
const { onOwnershipMoved } = require('../../host/ownership.cjs');

const textOf = (/** @type {unknown} */ v) => (typeof v === 'string' ? v.slice(0, 4096) : '');

/** The `!` commands each window runs, by chat: a window that goes, or reloads, takes its count with it. */
function commandCounts() {
  /** @type {Map<number, Map<string, number>>} */
  const windows = new Map();
  /** @param {import('electron').WebContents} sender */
  const of = (sender) => {
    const seen = windows.get(sender.id);
    if (seen) return seen;
    /** @type {Map<string, number>} */
    const chats = new Map();
    windows.set(sender.id, chats);
    sender.on('did-navigate', () => chats.clear());
    sender.once('destroyed', () => windows.delete(sender.id));
    return chats;
  };
  return {
    running: (/** @type {string} */ chatId) => [...windows.values()].some((chats) => chats.has(chatId)),
    note(/** @type {import('electron').WebContents} */ sender, /** @type {string} */ chatId, /** @type {boolean} */ on) {
      const chats = of(sender);
      const count = (chats.get(chatId) ?? 0) + (on ? 1 : -1);
      if (count > 0) chats.set(chatId, count);
      else chats.delete(chatId);
    },
  };
}

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {import('../../main.cjs').IpcDeps} deps
 */
function register(ipcMain, deps) {
  const { live, claude } = deps;
  const commands = commandCounts();
  // the SwitchRunner, the chat store and the controller are read when asked
  const mover = createChatMove({
    runner: () => live.switchRunner,
    chats: () => live.chats,
    controller: () => live.controller,
    copy: copiers({
      claude,
      codex: () => live.codex,
      register: (key, info) => live.claudeTurns.registerSession(key, info),
    }),
    discard: { claude: (id) => claude.deleteSession(id), codex: (id) => live.codex.threadDelete(id) },
    commandRunning: commands.running,
    scheduled: (key) => claude.scheduled(key),
    // the dev servers its agent started serve the old folder, and preview_start would find them by name in the new one
    moved: ({ chatId, from, to }) => (claude.chatMoved(chatId, from, to), live.devPreviews?.stopChat(chatId)),
    carryDiffs: (from, to) => live.codex.turnChanges?.copy(from, to),
    // a Codex that keeps no goals has none to lose
    goalOf: (threadId) =>
      live.codex
        .request('thread/goal/get', { threadId })
        .then((r) => r?.goal)
        .catch((error) => noteIgnored("read a moved chat's goal", error)),
  });
  onOwnershipMoved(mover.continued);
  ipcMain.on('chats:command', (e, chatId, on) => commands.note(e.sender, textOf(chatId), on === true));
  // the controller is open before the IPC modules register
  if (live.controller) {
    addGuard(live.controller, 'beforeDispatch', mover.beforeDispatch);
    addHook(live.controller, 'onFinished', mover.finished);
  }
  // a command left running in the chat's terminal stays in the old folder, a preview server stops: the dialog names both
  ipcMain.handle('chats:movePreview', (_e, chatId) => {
    const servers = (live.devPreviews?.list(textOf(chatId)) ?? []).filter((s) => s.live && s.proc).map((s) => s.name ?? s.display);
    return { ...mover.preview(textOf(chatId)), commands: pty.runningFor(textOf(chatId)), servers };
  });
  // the window forked the sessions: main keeps what the move left on the chat they came from
  ipcMain.handle('chats:forkMoved', (_e, sourceId, forkId, segments, cwd) =>
    mover.forked(textOf(sourceId), textOf(forkId), segments, textOf(cwd)),
  );
  ipcMain.handle('chats:move', (_e, chatId, target) =>
    mover.move(textOf(chatId), {
      projectId: textOf(target?.projectId),
      cwd: textOf(target?.cwd),
      from: textOf(target?.from),
      to: textOf(target?.to),
    }),
  );
}

module.exports = { register };
