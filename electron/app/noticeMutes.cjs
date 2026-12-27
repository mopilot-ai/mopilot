// Which chats are muted when a notification is decided: reads prefs.notifyMuted then, and finds the chat's project folder and machine in main (the folder is learnt when a turn starts, as reading it is not instant).
'use strict';
const path = require('node:path');
const { noteIgnored } = require('../ignored.cjs');
const { ProjectsStore } = require('../platform/projects.cjs');
const { noticeMuted, muteFolderKey, withMutedEntry } = require('../../shared/notifyMute.mjs');

/** @typedef {{ machineId?: string, folder?: string }} Where */

/**
 * @param {object} o
 * @param {any} o.live main's late-bound services
 * @param {() => any} o.prefs the saved preferences, read at each decision
 * @param {(chatId: string) => Promise<string | null>} o.chatProject the chat's project folder (session/chatProject.cjs)
 * @param {() => { id: string, codexId?: string, roots: { path: string }[] }[]} o.projects the saved projects
 */
function createNoticeMutes({ live, prefs, chatProject, projects }) {
  /** @type {Map<string, string>} chat id -> the folder last read for it */
  const folders = new Map();
  /** @type {Map<string, Where>} chat id -> what its last notice said of itself, for one raised with less (quiet hours' catch-up) */
  const said = new Map();

  /** The saved projects whose folder holds `folder`, by every id they go by. */
  function idsAt(folder) {
    const key = muteFolderKey(folder);
    return projects()
      .filter((p) => p.roots.some((r) => key === muteFolderKey(r.path) || key.startsWith(`${muteFolderKey(r.path)}/`)))
      .flatMap((p) => [p.id, p.codexId]);
  }

  /**
   * @param {string} chatId
   * @param {Where} [from] what the notice says of itself: a machine's chat this Mac keeps no record of, a terminal's folder
   */
  function placeOf(chatId, from) {
    if (from?.machineId || from?.folder) said.set(chatId, { machineId: from.machineId, folder: from.folder });
    const record = live.chats?.records.get(chatId);
    const meta = record?.meta;
    const before = said.get(chatId);
    const owner = live.hostOwnership?.get(chatId).hostId ?? 'local';
    const machineId = from?.machineId ?? (owner === 'local' && !record ? (before?.machineId ?? owner) : owner);
    const folder = meta?.worktreeOf || from?.folder || folders.get(chatId) || before?.folder || null;
    const here = machineId === 'local';
    return { chatId, machineId, folder, projectIds: [meta?.projectId, ...(folder && here ? idsAt(folder) : [])] };
  }

  return {
    placeOf,
    /**
     * Whether this chat's notice is silenced now.
     * @param {string} chatId
     * @param {boolean} needsYou
     * @param {Where} [from]
     */
    isMuted(chatId, needsYou, from) {
      try {
        const muted = prefs()?.notifyMuted;
        return !!muted && noticeMuted(muted, placeOf(chatId, from), needsYou);
      } catch (error) {
        // a mute that cannot be read silences nothing
        noteIgnored('look up whether a chat is muted', error);
        return false;
      }
    },
    /** Reads the chat's folder ahead of the notices its turn will raise. */
    async learn(/** @type {string} */ chatId) {
      try {
        const folder = await chatProject(chatId);
        if (folder) folders.set(chatId, folder);
      } catch (error) {
        noteIgnored("read a muted project's chat folder", error);
      }
    },
    forget(/** @type {string} */ chatId) {
      folders.delete(chatId);
      said.delete(chatId);
    },
  };
}

/**
 * A deleted chat's mute goes with it.
 * @param {any} live
 * @param {() => any} readState
 * @param {string} chatId
 */
function forgetMute(live, readState, chatId) {
  try {
    live.noticeMutes?.forget(chatId);
    const muted = readState()?.prefs?.notifyMuted;
    if (muted?.chats && Object.hasOwn(muted.chats, chatId))
      live.patchPrefs?.({ notifyMuted: withMutedEntry(muted, 'chats', chatId, null) });
  } catch (error) {
    noteIgnored("remove a deleted chat's mute", error);
  }
}

/** The saved projects, read from disk at each look. @param {string} userData */
const savedProjects = (userData) => () => new ProjectsStore(path.join(userData, 'projects.json')).list().projects;

module.exports = { createNoticeMutes, forgetMute, savedProjects };
