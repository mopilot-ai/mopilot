// IPC for chat snooze: a window snoozes a chat until a time, brings it back, or tells main it opened a chat that came back; main (electron/session/chatSnooze.cjs) decides, keeps the time and wakes the chat.
'use strict';
const { ChatSnooze } = require('../../session/chatSnooze.cjs');
const { noteIgnored } = require('../../ignored.cjs');

const idOf = (/** @type {unknown} */ v) => (typeof v === 'string' && v && v.length <= 256 ? v : null);

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {import('../../main.cjs').IpcDeps} deps
 */
function register(ipcMain, deps) {
  const { app, live } = deps;
  // the chat store opens after this module registers: it is read when asked
  const chats = {
    get records() {
      return live.chats?.records ?? new Map();
    },
    patchMeta: (/** @type {string} */ id, /** @type {Record<string, unknown>} */ patch) => live.chats?.patchMeta(id, patch) ?? false,
    isDeleted: (/** @type {string} */ id) => !!live.chats?.isDeleted?.(id),
  };
  const snooze = new ChatSnooze({
    chats,
    waiting: (chatId) => !!live.attention?.waiting(chatId),
    seen: (chatId) => !!live.controller?.viewing(chatId) && !live.notifier?.away(),
    parentOf: (chatId) => {
      const child = live.orchestrator?.journal.child(chatId);
      return child && !child.detached ? child.parentId : null;
    },
  });
  live.snooze = snooze;
  // a time that passed while the app was closed or the Mac slept is woken at the first moment a window is back
  const sweep = () => {
    try {
      snooze.check();
    } catch (error) {
      noteIgnored('wake snoozed chats whose time has come', error);
    }
  };
  setImmediate(sweep);
  app.on?.('browser-window-focus', sweep);
  ipcMain.handle('snooze:set', (_e, chatId, until) => {
    const id = idOf(chatId);
    return id ? snooze.snooze(id, until) : { ok: false, reason: 'gone' };
  });
  ipcMain.handle('snooze:clear', (_e, chatId) => {
    const id = idOf(chatId);
    return !!id && snooze.clear(id);
  });
  ipcMain.handle('snooze:opened', (_e, chatId) => {
    const id = idOf(chatId);
    return !!id && snooze.opened(id);
  });
}

module.exports = { register };
