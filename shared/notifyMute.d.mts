// Types of shared/notifyMute.mjs.

/** A muted project, known by its saved ids and folder keys (muteFolderKey), with the name Settings lists it under. */
export interface MutedProject {
  name: string;
  ids: string[];
  folders: string[];
}

/** prefs.notifyMuted. `chats` and `machines` map an id to the name it was muted under; `asks` also mutes approvals and questions. */
export interface NotifyMuted {
  chats?: Record<string, string>;
  projects?: MutedProject[];
  machines?: Record<string, string>;
  asks?: boolean;
}

/** Where a chat is: its app chat id, the saved project ids and folder it runs in, and its machine ('' or 'local' for this Mac). */
export interface MutePlace {
  chatId: string;
  projectIds?: (string | null | undefined)[];
  folder?: string | null;
  machineId?: string | null;
}

export function muteFolderKey(folder: string, machineId?: string | null): string;
export function mutedBy(muted: NotifyMuted | null | undefined, place: MutePlace): 'chat' | 'project' | 'machine' | null;
export function noticeMuted(muted: NotifyMuted | null | undefined, place: MutePlace, needsYou: boolean): boolean;
export function withMutedEntry(
  muted: NotifyMuted | null | undefined,
  list: 'chats' | 'machines',
  key: string,
  name: string | null,
): NotifyMuted;
export function withMutedProject(muted: NotifyMuted | null | undefined, project: MutedProject, on: boolean): NotifyMuted;
export function projectMuted(muted: NotifyMuted | null | undefined, project: Pick<MutedProject, 'ids' | 'folders'>): boolean;
