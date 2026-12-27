// IPC for the attention feed: main's one list of the chats that need the person (electron/session/attentionFeed.cjs), wired to the live sessions and chats, with its count on the Dock icon.
'use strict';
const path = require('node:path');
const { AttentionFeed } = require('../../session/attentionFeed.cjs');
const { noticeHooks } = require('../noticeHooks.cjs');
const { addHook } = require('../../session/hookChain.cjs');
const { onHold } = require('../../session/needsYou.cjs');
const { isMomoMeta } = require('../../../shared/momoChat.mjs');
const { isBotMeta } = require('../../../shared/molly/chat.mjs');

/** The chat as the feed lists it: false for one never listed (deleted, archived, MoMo's or a bot's: their own surfaces show what waits), null for one this Mac has no record of. */
function listedChat(live, chatId) {
  if (live.chats?.isDeleted?.(chatId)) return false;
  const record = live.chats?.records.get(chatId);
  const meta = record?.meta;
  if (record) {
    if (typeof meta?.archived === 'number' || isMomoMeta(meta) || isBotMeta(meta)) return false;
    return { title: live.controller?.chatTitle(chatId) || '', unread: !!meta?.unread };
  }
  // a terminal chat gets a record only once something marks it
  const terminal = live.terminalChats?.view(chatId);
  return terminal ? { title: terminal.title || terminal.label } : null;
}

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {import('../../main.cjs').IpcDeps} deps
 */
function register(ipcMain, deps) {
  const { app, live, broadcastAll } = deps;
  const { isLinkedChild, isSnoozed } = noticeHooks(live);
  const feed = new AttentionFeed({
    file: path.join(app.getPath('userData'), 'attention.json'),
    // get() would make a state for a chat the store does not track
    session: (chatId) => (live.controller?.state.has?.(chatId) ? live.controller.state.get(chatId) : null),
    chat: (chatId) => listedChat(live, chatId),
    seen: (chatId) => !!live.controller?.viewing(chatId) && !live.notifier?.away(),
    // a compaction main started on its own is no new work to the person (controller runtime `silent`)
    quiet: (chatId) => live.controller?.rts?.get(chatId)?.silent === true,
    isLinkedChild,
    // a snoozed chat leaves the feed, the Dock count and the next-attention list; a need or a failure wakes it (electron/session/chatSnooze.cjs)
    snoozed: isSnoozed,
    wake: (chatId, reason) => live.snooze?.wake(chatId, reason),
    publish: (items) => {
      // the Dock icon on macOS (the launcher's count on Linux; nothing on Windows)
      app.setBadgeCount?.(items.length);
      broadcastAll('attention:changed', items);
    },
  });
  live.attention = feed;
  // a sign-in handed to the person outlives its turn: the chat waits for them, it did not just finish
  onHold(live, (chatId, step) => feed.held(chatId, step));
  // after every IPC module has made its services (ipc/chats.cjs makes the deletion service after this one)
  setImmediate(() => {
    if (live.chatDeletion) addHook(live.chatDeletion, 'onDeleted', (/** @type {{ chatId: string }} */ r) => feed.forget(r.chatId));
    // unseen outcomes from the last run count on the Dock icon before any window asks
    feed.refresh();
  });
  // coming back to a window is seeing the chats it shows
  app.on?.('browser-window-focus', () => feed.viewed());
  ipcMain.handle('attention:list', () => {
    feed.refresh();
    return feed.list();
  });
  ipcMain.handle('attention:dismiss', (_e, chatId) => feed.dismiss(typeof chatId === 'string' && chatId ? chatId : null));
}

module.exports = { register, listedChat };
