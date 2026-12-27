// What the chat-row sidebar tools read and write in the running app: the chat store, the session host, snooze, automatic
// archiving's own archive, and everything that holds a chat from being archived.
'use strict';
const { clock } = require('../../platform/ports/clock.cjs');
const { goalHolds } = require('../../session/goalStatus.cjs');

/** @param {any} live the app's services, each read when a tool runs: several come up after the tools register */
function sidebarChatDeps(live) {
  /** Why the chat can't be archived now, as the end of "That chat ...", or null. */
  const held = (id) => {
    const state = live.controller?.state;
    const s = state?.has(id) ? state.get(id) : null;
    if (live.attention?.waiting(id) || s?.turn === 'awaitingUser' || s?.approvals.length) return 'is waiting on the user';
    if (s?.turn === 'running' || (state && goalHolds(state.goalStatus(id)))) return 'is working';
    if (s?.queue.length || live.orchestrator?.journal.data.queue.some((e) => e.chatId === id)) return 'has queued messages';
    if (s?.pendingSwitch) return 'has a harness switch pending';
    if (live.terminalChats?.list().some((v) => v.chatId === id && v.process === 'running')) return 'is running a terminal';
    return null;
  };
  return {
    deleted: (id) => !!live.chats.isDeleted?.(id),
    takeIn: async (id) => live.peerRuntime?.takeIn(id),
    titles: async () => (await live.peerRuntime?.titles()) ?? new Map(),
    chats: {
      held,
      meta: (id) => live.chats.records.get(id)?.meta,
      rename: (id, title) => {
        live.chats.ensure(id);
        return live.sessionHost.setTitle(id, title);
      },
      archive: (id) => live.archiveChat(id),
      unarchive: (id) => live.sessionHost.unarchive(id),
      snooze: (id, until) => live.snooze.snooze(id, until),
      wake: (id) => live.snooze.clear(id),
      now: () => clock.now(),
    },
  };
}

module.exports = { sidebarChatDeps };
