// Ownership and projection of the lazily read recent list as the Chrome side panel and a phone read it (chats.recent): what the sidebar shows, the app's pin and unread flags, the login it runs on where its harness has several, and the chat that started it.
'use strict';
const { noteIgnored } = require('../ignored.cjs');
const { createPhoneSources, readAll } = require('./phoneListSources.cjs');
const { listChats } = require('../capabilities/tools/chatList.cjs');
const { nativeIdsOf } = require('../platform/chats.cjs');
const { isOwnChatMeta } = require('../../shared/molly/chat.mjs');
const { parseKind } = require('../../shared/harnessKind.mjs');
const { stateOf } = require('../remote/chatState.cjs');

/** The login a chat runs on where its harness has several accounts to tell apart, else null; a failed read costs the chip, never the list. */
function accountChipOf(/** @type {any} */ live, /** @type {string} */ chatId) {
  try {
    return live.capsService?.accountChip(chatId) ?? null;
  } catch (error) {
    noteIgnored('read a chat account chip', error);
    return null;
  }
}

/** Whether the login a chat runs on is the computer's default one; a failed read costs the flag, never the list. */
function accountIsDefault(/** @type {any} */ live, /** @type {string} */ chatId) {
  try {
    return live.capsService?.accountIsDefault(chatId) === true;
  } catch (error) {
    noteIgnored('read whether a chat runs on the default login', error);
    return false;
  }
}

/**
 * @param {any} live main's live services (chats, capsService)
 * @param {{ id: string, title: string, harness: string, lastActivity: string, project: string, projectId?: string, projectHint?: string }} c a chat as listChats names it
 */
function recentRow(live, c) {
  const account = accountChipOf(live, c.id);
  const meta = live.chats.records.get(c.id)?.meta;
  return {
    id: c.id,
    title: c.title,
    harness: c.harness,
    at: Date.parse(c.lastActivity),
    project: c.project,
    // additive: what tells two projects of one name apart (an old Mac sends none)
    projectId: c.projectId,
    // additive: what tells this project from another of its name (the last parent folders, as the sidebar shows it); only a shared name has one
    ...(c.projectHint && { projectHint: c.projectHint }),
    pinned: meta?.pinned === true,
    unread: meta?.unread === true,
    // additive: the login the chat runs on, where there are several to tell apart, and whether it is the computer's default (an old Mac sends neither)
    ...(account && { account, ...(accountIsDefault(live, c.id) && { accountDefault: true }) }),
    // additive: the chat that started it, so a phone nests it under that chat as the sidebar does, and how its last turn
    // ended (an old Mac sends neither, and an old phone ignores them)
    ...linkOf(live, c.id),
  };
}

/**
 * The chat that started this one, as the sidebar nests it (the orchestration journal's link, unless the user detached
 * it), and how its last turn ended; nothing for a chat no chat started.
 */
function linkOf(/** @type {any} */ live, /** @type {string} */ chatId) {
  const link = live.orchestrator?.journal?.child(chatId);
  if (!link || link.detached || typeof link.parentId !== 'string' || !link.parentId) return null;
  return { parentId: link.parentId, ...(link.lastReport?.how && { ended: link.lastReport.how }) };
}

/**
 * The listed chats that wait for the person, each with the chats it was started from, which it is shown under.
 * @param {any} live @param {Set<string>} listed @returns {Set<string>}
 */
function waitingIn(live, listed) {
  const { state } = live.controller;
  /** @type {Set<string>} */
  const found = new Set();
  for (const id of state.all())
    if (listed.has(id) && stateOf(state.get(id).turn) === 'waiting')
      for (let at = id; at && !found.has(at); at = linkOf(live, at)?.parentId) found.add(at);
  return found;
}

/** Whether MoPilot has a chat on this harness that the list would show: among the archived ones, or the others. */
function hasChatOn(/** @type {any} */ live, /** @type {string} */ family, /** @type {boolean} */ archived) {
  // MoMo's chats are in no list
  for (const { segments, meta } of live.chats.records.values())
    if (!isOwnChatMeta(meta ?? {}) && (typeof meta?.archived === 'number') === archived)
      if (segments.some((/** @type {{ kind: string }} */ s) => parseKind(s.kind)?.family === family)) return true;
  return false;
}

/**
 * Cache only on demand: constructing main's services must not start an inactive harness or consume sidebar pages.
 * A chat mutation retires native-list reads; source completion notifies consumers without invalidating itself.
 * @param {{ sources: Record<string, (archived: boolean) => Promise<any[]>>, live: any, home: string,
 * projects: () => any[], prefs: () => any, changed: () => void }} o
 */
function createRecentList({ sources, live, home, projects, prefs, changed }) {
  let generation = 0;
  const cached = createPhoneSources(sources, { generation: () => generation, changed });
  /** @type {Set<string>} the chats a list has shown since the app started: a harness has each, and none is MoMo's */
  const shown = new Set();
  return {
    invalidate: () => {
      generation++;
    },
    /**
     * A chat MoPilot never opened (started in a terminal, say) is in the list but has no record, and only a chat with one
     * can be read or written to. It gets its record once a request names it, as it does when the app's window opens it
     * (ipc/sessions.cjs session:snapshot). An id no list showed gets none. Whether it was made now.
     * @param {string} chatId @returns {boolean}
     */
    adopt: (chatId) => shown.has(chatId) && !live.chats.records.has(chatId) && live.chats.ensure(chatId),
    /**
     * One page, newest first. A phone and the panel get what is read by now and are told of the rest (`changed`). A
     * caller told nothing later says how long to wait for the harnesses' lists (`waitMs`) and where to put the harnesses
     * whose chats are still missing (`unavailable`). `waitingFirst`: the chats that wait for the person come before all
     * others, so a phone's first page has them however many chats are newer, each with the chats it is shown under; a
     * search and the archive keep the order of time.
     * @param {number} limit @param {boolean} archived @param {number} [offset] @param {string} [query]
     * @param {{ waitMs?: number, unavailable?: { harness: string, error: string }[], waitingFirst?: boolean }} [how]
     */
    async read(limit, archived, offset = 0, query = '', { waitMs, unavailable: missing, waitingFirst = false } = {}) {
      const sessions = await readAll(cached, archived, waitMs);
      const { chats, unavailable = [] } = listChats(
        {
          projects: projects(),
          home,
          prefs: prefs(),
          records: live.chats.records,
          natives: nativeIdsOf(live.chats.records),
          sessions,
          maxLimit: 201,
          query,
          ...(waitingFirst && !archived && !query && { first: (/** @type {Set<string>} */ listed) => waitingIn(live, listed) }),
        },
        { limit, offset, include_archived: archived, only_archived: archived },
      );
      // a harness that isn't installed fails every read and has no chats to miss, unless MoPilot has some from before
      for (const u of missing ? unavailable : [])
        if (!(/** @type {any} */ (sessions[u.harness]).notInstalled) || hasChatOn(live, u.harness, archived)) missing?.push(u);
      for (const c of chats) shown.add(c.id);
      return chats.map((c) => recentRow(live, c));
    },
  };
}

module.exports = { recentRow, createRecentList };
