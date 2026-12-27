// Sidebar sections and the chats filed in them: the one path the menus, drag and drop and the several-chat selection use.
import { get, set, setPrefs, toast } from '../store/core';
import { clearChatSelection, useChatSelection } from '../store/chatSelection';
import { familiesOf } from '../lib/sidebarFamilyIndex';
import { isOwnChat } from '../lib/botChats';
import { sectionOfChat, type SidebarSection } from '../lib/chatSections';
import { familyLineageNow } from './harness/claude/desktopLineage';
import type { AppState } from '../store/state';

/** The section being named inline; transient UI state kept outside AppState's declared fields. */
export type SectionRename = Partial<AppState> & { renamingSection?: string | null };

const sectionsNow = (): SidebarSection[] => get().prefs.sidebarSections ?? [];

/** Of `ids`, the chats that can be filed: still here, not MoMo's or a bot's, and not a session another chat started. */
export function fileable(ids: readonly string[], s: AppState = get()): string[] {
  const families = familiesOf(familyLineageNow(), s.threadOrder ?? [], s.threads ?? {}, s.momoChats, s.botChats, 'listed');
  const nested = new Set([...families.descendants.values()].flat());
  return ids.filter((id) => !!s.threads?.[id] && !nested.has(id) && !isOwnChat(s.momoChats, s.botChats, id));
}

/** What a drag of `from` carries: the whole selection when it is one of several selected rows. */
export function draggedChats(from: string): string[] {
  const { ids } = useChatSelection.getState();
  return ids.length > 1 && ids.includes(from) ? ids : [from];
}

export const chatSectionNow = (id: string) => sectionOfChat(sectionsNow(), get().chatSection ?? {}, id);

/** Files chats into a section, or with null takes them out, so each returns to its own project or Recents. */
export function fileChats(ids: readonly string[], sectionId: string | null) {
  const moving = fileable(ids);
  if (!moving.length) return;
  set((s) => {
    const next = { ...s.chatSection };
    for (const id of moving) {
      if (sectionId) next[id] = sectionId;
      else delete next[id];
    }
    return { chatSection: next };
  });
  clearChatSelection();
}

/** A drag ending somewhere whose home is `sectionId` (null: a project or Recents). False when every chat is there already. */
export function fileDragged(from: string, sectionId: string | null): boolean {
  const away = draggedChats(from).filter((id) => chatSectionNow(id) !== sectionId);
  if (away.length) fileChats(away, sectionId);
  return away.length > 0;
}

export const renameSectionNow = (id: string | null) => set({ renamingSection: id } as SectionRename);

/** A new section, named inline where the sidebar draws it; `chatIds` are filed in it. */
export function createSection(chatIds: readonly string[] = []): string {
  const id = Math.random().toString(36).slice(2, 8);
  setPrefs({ sidebarSections: [...sectionsNow(), { id, name: 'New section' }] });
  fileChats(chatIds, id);
  renameSectionNow(id);
  return id;
}

export function renameSection(id: string, name: string) {
  setPrefs({ sidebarSections: sectionsNow().map((s) => (s.id === id ? { ...s, name } : s)) });
}

/** Moves a section before or after another one. */
export function placeSection(from: string, target: string, after: boolean) {
  const sections = sectionsNow();
  const moved = sections.find((s) => s.id === from);
  if (!moved || from === target) return;
  const rest = sections.filter((s) => s !== moved);
  const at = rest.findIndex((s) => s.id === target);
  if (at < 0) return;
  rest.splice(at + Number(after), 0, moved);
  setPrefs({ sidebarSections: rest });
}

/** Removes a section and its projects' places. Chats keep their meta, which now names nothing, so Undo brings them back. */
export function removeSection(id: string) {
  const sections = sectionsNow();
  const at = sections.findIndex((s) => s.id === id);
  if (at < 0) return;
  const places = get().prefs.projectSection ?? {};
  const projects = Object.keys(places).filter((project) => places[project] === id);
  setPrefs({
    sidebarSections: sections.filter((s) => s.id !== id),
    projectSection: Object.fromEntries(Object.entries(places).filter(([, section]) => section !== id)),
  });
  const undo = () => {
    const now = sectionsNow();
    if (now.some((s) => s.id === id)) return;
    const next = [...now];
    next.splice(at, 0, sections[at]);
    const current = get().prefs.projectSection ?? {};
    // a project filed elsewhere since stays where it was put
    const back = Object.fromEntries(projects.filter((project) => !current[project]).map((project) => [project, id]));
    setPrefs({ sidebarSections: next, projectSection: { ...current, ...back } });
  };
  toast('Section removed. Its chats and projects stay.', 'info', { action: { label: 'Undo', run: undo } });
}
