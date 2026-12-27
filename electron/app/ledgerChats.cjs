// What the window is told of the chats in the ledger's usage by chat: MoMo's and the bots' are left out, a deleted one is said to be, and a chat the window has not loaded gets its name and project, whichever agent it runs on.
const { isOwnChatMeta } = require('../../shared/molly/chat.mjs');
const { parseKind } = require('../../shared/harnessKind.mjs');
const { segmentKey } = require('../platform/segmentOwner.cjs');
const { nativeGone } = require('../session/chatDeletion.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { appChatTitles } = require('./chatTitles.cjs');

/** How many of the chats that used the most are named: the page lists eight, and may leave some of these out itself. */
const NAMED = 16;

/**
 * @typedef {{ chats?: { records: Map<string, any>, record: (id: string) => any, isDeleted: (id: string) => boolean } | null,
 *   codex?: any, claudeTurns?: any, acpHost?: any, terminalChats?: any,
 *   chatProjects?: { chatProject: (id: string) => Promise<string | null> } | null }} ChatSources main's live services
 * @typedef {{ deleted?: true, title?: string, preview?: string, folder?: string, projectId?: string }} ChatInfo
 */

/** The NAMED chats that used the most tokens, in the page's order. @param {import('../ledger/chatUsage.cjs').ChatRow[]} rows */
function mostUsed(rows) {
  /** @type {Map<string, number>} */
  const tokens = new Map();
  for (const r of rows) tokens.set(r.chat, (tokens.get(r.chat) ?? 0) + r.in + r.out + r.cacheRead + r.cacheWrite);
  const ids = [...tokens.keys()].sort((a, b) => Number(tokens.get(b)) - Number(tokens.get(a)) || a.localeCompare(b));
  return new Set(ids.slice(0, NAMED));
}

/**
 * @param {import('../ledger/chatUsage.cjs').ChatRow[]} all @param {ChatSources | undefined} live @param {unknown} known the chat ids the window has
 * @param {Set<string>} [own] chats left out whose record is gone
 */
async function describeChats(all, live, known, own = new Set()) {
  const records = live?.chats?.records;
  const rows = all.filter((r) => !own.has(r.chat) && !isOwnChatMeta(records?.get(r.chat)?.meta));
  const has = new Set(Array.isArray(known) ? known : []);
  const named = mostUsed(rows);
  /** @type {Record<string, ChatInfo>} */
  const chats = {};
  for (const id of new Set(rows.map((r) => r.chat))) {
    const meta = records?.get(id)?.meta;
    if (live?.chats?.isDeleted(id)) chats[id] = { deleted: true, ...place(meta, null) };
    else if (!has.has(id)) chats[id] = await describe(id, live, meta, named.has(id));
  }
  return { rows, chats };
}

/** Where a chat's usage counts: its worktree's project, else its folder (kept when it was deleted), and its assigned project. */
function place(meta, read) {
  const folder = meta?.worktreeOf || meta?.folder || read;
  return { ...(folder ? { folder } : {}), ...(meta?.projectId ? { projectId: meta.projectId } : {}) };
}

/** A chat the window has not loaded; what cannot be read is left out. @returns {Promise<ChatInfo>} */
async function describe(id, live, meta, wantsName) {
  try {
    const read = meta?.worktreeOf || meta?.folder ? null : await live?.chatProjects?.chatProject(id);
    return { ...(wantsName && live?.chats ? await nameOf(id, live, meta) : {}), ...place(meta, read) };
  } catch (error) {
    noteIgnored('describe a chat for its usage', error);
    return place(meta, null);
  }
}

/** Whether a native session is still there, and its first words: null when it is not. */
const PROBE = {
  codex: async (seg, live) => {
    const thread = (await live.codex.threadRead(seg.nativeId))?.thread;
    // a sub-agent's thread is no chat of its own
    return thread && !thread.parentThreadId ? { preview: thread.preview } : null;
  },
  claude: async (seg, live) => {
    const info = await live.claudeTurns.api.info(seg.nativeId);
    return info ? { preview: info.summary || info.firstPrompt } : null;
  },
  acp: async (seg, live) => ((await live.acpHost.history(segmentKey(seg.kind, seg.nativeId))).length ? {} : null),
  terminal: async (seg, live) => (live.terminalChats?.cwdOf(segmentKey(seg.kind, seg.nativeId)) ? {} : null),
};

/** Codex's answers for a thread it no longer has, beside those a delete gets. */
const NO_THREAD = /\bthread not (found|loaded)\b/i;

/**
 * The chat's name as the app names it, else its first words; deleted when no agent behind it has it any more (a deletion
 * is remembered only until MoPilot quits, so after a restart this is what says so).
 * @returns {Promise<ChatInfo>}
 */
async function nameOf(id, live, meta) {
  const record = live.chats.records.get(id) ?? live.chats.record(id);
  // a chat with no saved record still has its own first session to read
  const titles = appChatTitles({ ...live, chats: { records: { get: () => record } } });
  const title = await titles.nameOf(id);
  if (title) return { title };
  const initial = meta?.initialTitle ? { title: meta.initialTitle } : {};
  let unsure = false;
  for (const seg of record.segments) {
    const family = parseKind(seg.kind)?.family;
    if (!family) continue;
    try {
      const found = await PROBE[family](seg, live);
      if (found) return { ...initial, ...(found.preview ? { preview: String(found.preview).slice(0, 500) } : {}) };
    } catch (error) {
      if (nativeGone(family, error) || NO_THREAD.test(String(error?.message))) continue;
      noteIgnored('look for a chat in its agent', error);
      unsure = true;
    }
  }
  return unsure ? initial : { deleted: true };
}

module.exports = { describeChats, NAMED };
