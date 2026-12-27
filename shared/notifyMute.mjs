// Muted chats, projects and machines (prefs.notifyMuted): the one decision of whether a chat's notice is silenced, for the Mac and for a phone's push.

/**
 * A project folder as a mute is kept: the folder's full path, with the machine it is on in front (none for this Mac).
 * A worktree Claude Code made inside a project is that project's folder.
 * @param {string} folder
 * @param {string | null} [machineId]
 */
export function muteFolderKey(folder, machineId) {
  const path = String(folder ?? '')
    .replace(/\\/g, '/')
    .replace(/\/\.claude\/worktrees\/[^/]+(\/.*)?$/, '')
    .replace(/(?!^)\/+$/, '');
  return `${onMachine(machineId)}\n${path}`;
}

/** '' for this Mac. */
const onMachine = (machineId) => (!machineId || machineId === 'local' ? '' : machineId);

/** Whether any of a muted project's saved ids or folders is one of `ids` or `folders`. */
const sameProject = (project, ids, folders) =>
  (project.ids ?? []).some((id) => ids.includes(id)) || (project.folders ?? []).some((key) => folders.includes(key));

/**
 * What mutes this chat: 'chat', 'project', 'machine', or null.
 * @param {import('./notifyMute.d.mts').NotifyMuted | null | undefined} muted
 * @param {import('./notifyMute.d.mts').MutePlace} place
 */
export function mutedBy(muted, { chatId, projectIds, folder, machineId }) {
  if (!muted) return null;
  if (chatId && Object.hasOwn(muted.chats ?? {}, chatId)) return 'chat';
  if (onMachine(machineId) && Object.hasOwn(muted.machines ?? {}, onMachine(machineId))) return 'machine';
  const ids = (projectIds ?? []).filter(Boolean);
  const folders = folder ? [muteFolderKey(folder, machineId)] : [];
  return (muted.projects ?? []).some((project) => sameProject(project, ids, folders)) ? 'project' : null;
}

/**
 * Whether a chat's notice is silenced: no banner, no sound, no push. A notice that needs the person (an approval, a
 * question) still goes unless they chose to mute those too. The unread mark is not this function's: it always stays.
 * @param {import('./notifyMute.d.mts').NotifyMuted | null | undefined} muted
 * @param {import('./notifyMute.d.mts').MutePlace} place
 * @param {boolean} needsYou
 */
export function noticeMuted(muted, place, needsYou) {
  return !!mutedBy(muted, place) && (!needsYou || muted?.asks === true);
}

/** The preference with `key` of `chats` or `machines` set to its name, or removed when `name` is null. */
export function withMutedEntry(muted, list, key, name) {
  const next = { ...muted?.[list] };
  if (name === null) delete next[key];
  else next[key] = name;
  return { ...muted, [list]: next };
}

/** The preference with the project muted (in place of any entry it overlaps) or, with `on` false, unmuted. */
export function withMutedProject(muted, project, on) {
  const others = (muted?.projects ?? []).filter((p) => !sameProject(p, project.ids ?? [], project.folders ?? []));
  return { ...muted, projects: on ? [...others, project] : others };
}

/** Whether this project (by its saved ids and folders) is muted. */
export function projectMuted(muted, project) {
  return (muted?.projects ?? []).some((p) => sameProject(p, project.ids ?? [], project.folders ?? []));
}
