// Every chat as the worktree cleanup rules see it: the folders it works in, whether it holds them right now, and when it was last used. Throws, saying why, when that can't be told.
const { firstSegment, toRendererSegment } = require('../platform/chats.cjs');
const { busy } = require('../session/controllerEvents.cjs');
const { goalHolds } = require('../session/goalStatus.cjs');
const { isSnoozed } = require('../../shared/snooze.mjs');
const { isOwnChatMeta } = require('../../shared/molly/chat.mjs');
const { parseKind } = require('../../shared/harnessKind.mjs');
const { clock } = require('../platform/ports/clock.cjs');
const { noteIgnored } = require('../ignored.cjs');

/** A chat's title, short enough for one line of a notice. */
const named = (/** @type {unknown} */ title) => {
  const letters = [...String(title || 'Untitled chat')];
  return letters.length > 24 ? `${letters.slice(0, 23).join('')}\u2026` : letters.join('');
};

/**
 * What one run of the rules reads once: the harnesses' lists (a chat's folder and last activity), which chats and
 * sessions there were then, and each session's folder as read. Filled by the first call that gets it.
 * @typedef {{ at?: Map<string, number>, cwds?: Map<string, string>, listed?: Set<string>, answered?: Set<string>,
 *   sessions?: Set<string>, revs?: Map<string, unknown>, folders?: Map<string, string | null> }} Kept
 */

/** A chat's sessions, the current one last; a chat with no record yet names its first. */
const sessionsOf = (/** @type {any} */ record, /** @type {string} */ id) =>
  record?.segments?.length ? record.segments : [firstSegment(id)];
const sessionName = (/** @type {string} */ id, /** @type {any} */ seg) => `${id}\n${seg.kind}:${seg.nativeId}`;

async function listOnce(/** @type {any} */ live, /** @type {Required<Kept>} */ kept) {
  const { state } = live.controller;
  Object.assign(kept, { at: new Map(), cwds: new Map(), listed: new Set(), answered: new Set(), folders: new Map() });
  // taken before the lists: a chat made or moved while they are read is not one they answered about
  const chats = [...live.chats.records].filter(([, r]) => !isOwnChatMeta(r.meta));
  kept.sessions = new Set(chats.map(([id, r]) => sessionName(id, sessionsOf(r, id).at(-1))));
  kept.revs = new Map(state.all().map((/** @type {string} */ id) => [id, state.get(id).rev]));
  for (const [family, list] of Object.entries(live.autoArchive.o.sources)) {
    try {
      for (const s of await /** @type {() => Promise<any[]>} */ (list)()) {
        kept.listed.add(s.key);
        if (Number.isFinite(s.at)) kept.at.set(s.key, Math.max(kept.at.get(s.key) ?? 0, s.at));
        if (typeof s.cwd === 'string' && s.cwd) kept.cwds.set(s.key, s.cwd);
      }
      kept.answered.add(family);
    } catch (error) {
      // a chat of this harness then has no known last use, so "not used" leaves its worktree
      noteIgnored(`list ${family} chats for the worktree rules`, error);
    }
  }
}

/**
 * @param {object} o
 * @param {any} o.live
 * @param {(chatId: string) => boolean} o.shown a window shows the chat
 * @param {(chatId: string) => boolean} [o.wasDeleted] an earlier process deleted the chat: so it is while every agent of
 *   its sessions answers and lists none of them, and nothing goes on in it, since one that could not be deleted then is back now
 * @param {Kept} [o.kept] the same object for a survey and its removals: only what can change is read again
 * @param {{ get: (id: string) => number | undefined, set: (id: string, at: number) => unknown }} [o.used] each chat's
 *   last use as it could last be told, for one whose session is gone since
 * @returns {Promise<import('../platform/worktreeRules.cjs').Chat[]>}
 */
async function ruleChats({ live, shown, kept: once = {}, used = new Map(), wasDeleted = () => false }) {
  const { chats, controller, chatFolderOf, autoArchive } = live;
  if (!chats || !controller || !chatFolderOf || !autoArchive) throw new Error("Chats aren't loaded yet.");
  const kept = /** @type {Required<Kept>} */ (once);
  if (!kept.listed) await listOnce(live, kept);
  const scheduled = new Set((live.scheduler ? await live.scheduler.list() : []).map((t) => t.target_thread_id));
  const { state } = controller;
  const journal = live.orchestrator?.journal.data;
  const working = (/** @type {string} */ id) => {
    if (journal && (journal.dependants[id] || journal.queue.some((e) => e.chatId === id))) return true;
    if (goalHolds(state.goalStatus(id))) return true;
    if (!state.has(id)) return false;
    const s = state.get(id);
    return busy(s) || s.queue.length > 0 || s.approvals.length > 0 || !!s.pendingSwitch;
  };
  /** A session keeps its folder, so it is read once; one that didn't read is tried again while its chat is held. */
  const folderOf = async (/** @type {string} */ id, /** @type {string} */ name, /** @type {boolean} */ held) => {
    const had = kept.folders.get(name);
    if (had || (had === null && !held)) return had;
    let folder = null;
    try {
      folder = (await chatFolderOf(id)) ?? null;
    } catch (error) {
      noteIgnored("read a chat's folder for the worktree rules", error);
    }
    kept.folders.set(name, folder);
    return folder;
  };
  /** @type {import('../platform/worktreeRules.cjs').Chat[]} */
  const out = [];
  // a chat with a turn under way may have no record and be in no list yet: main's session state names it
  for (const id of autoArchive.candidates([...kept.listed, ...state.all()])) {
    const record = chats.records.get(id);
    const meta = record?.meta;
    if (meta && isOwnChatMeta(meta)) continue;
    // a record a newer version wrote, or one that can't be read, may work anywhere
    if (chats.newer.has(id) || chats.unreadable.has(id)) throw new Error("A chat can't be read, so nothing is removed.");
    const sessions = sessionsOf(record, id);
    const answered = (/** @type {any} */ s) => kept.answered.has(/** @type {string} */ (parseKind(s.kind)?.family));
    const seg = sessions.at(-1);
    const key = toRendererSegment(seg).nativeId;
    const name = sessionName(id, seg);
    const loaded = state.has(id);
    const archived = typeof meta?.archived === 'number' ? meta.archived : null;
    // going on now, or only marked on its record, which stays when the chat is deleted
    const active = scheduled.has(id) || shown(id) || working(id);
    const before = !active && wasDeleted(id) && !sessions.some((/** @type {any} */ s) => kept.listed.has(toRendererSegment(s).nativeId));
    const deleted = !!chats.isDeleted(id) || (before && sessions.every(answered));
    // an agent that doesn't answer may still have it: it holds the worktrees it was seen in, and stops nothing else
    const unsure = before && !deleted;
    const held = active || unsure || !!meta?.pinned || isSnoozed(meta?.snooze) || meta?.goalHeld != null;
    const listed = kept.cwds.get(key);
    let folder = listed;
    // the lists name most; a session loaded now works where it says, which a list can be behind
    if ((record || loaded) && (loaded || !listed)) folder = (await folderOf(id, name, held)) ?? listed;
    folder ??= kept.cwds.get(id);
    // a chat that has started and whose folder doesn't read might work in any worktree
    const started = record?.segments?.length || (loaded && held);
    let lost = false;
    if (typeof folder !== 'string' && started && !deleted) {
      // its agent answered and no longer knows the session: it can't work anywhere, and its next message can't start there
      lost = unsure || (!active && kept.sessions.has(name) && answered(seg) && !kept.listed.has(key));
      if (!lost && archived === null) throw new Error(`Can't tell where \u201c${named(meta?.title)}\u201d works. Archive it to clean up.`);
    }
    const extra = meta?.config?.additionalDirectories;
    const folders = [folder, ...(Array.isArray(extra) ? extra : [])].filter((f) => typeof f === 'string' && f);
    if (!folders.length && !lost) continue;
    let usedAt = autoArchive.lastActive(id, kept.at) ?? (archived === null ? null : Math.max(archived, meta.activeAt ?? 0));
    // what happened in it since the lists were read is a use now
    if (loaded && kept.revs.get(id) !== state.get(id).rev) usedAt = clock.now();
    if (lost) {
      const listedAt = sessions.map((/** @type {any} */ s) => kept.at.get(toRendererSegment(s).nativeId) ?? 0);
      usedAt = Math.max(meta?.activeAt ?? 0, archived ?? 0, used.get(id) ?? 0, ...listedAt) || null;
    } else if (usedAt !== null) used.set(id, usedAt);
    out.push({ id, folders, deleted, held, usedAt, lost });
  }
  return out;
}

module.exports = { ruleChats };
