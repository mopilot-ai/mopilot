// What the sidebar draws where once chats and projects are in sections; the sidebar and the next-chat shortcuts share it.
import { useMemo } from 'react';
import { useStore } from '../../store/core';
import { DEFAULT_PREFS, type Thread } from '../../store/types';
import { sectionedGroups, sectionKey, sortManual, splitBySection, withoutFiled, type SidebarSection } from '../../lib/chatSections';
import type { ProjectGroupData } from './projectGroups';
import { useSidebarOrganize } from './useSidebarOrganize';

const EMPTY_SECTIONS: SidebarSection[] = [];
const EMPTY_MAP: Record<string, string> = {};
const NO_ORDER: Record<string, string[]> = {};

export interface SectionView {
  section: SidebarSection;
  chats: Thread[];
  projects: ProjectGroupData[];
  /** saved projects were put in it, listed now or not */
  holdsProjects: boolean;
}

/** What the sidebar draws where: each section's chats and projects, and the lists without what moved into one. */
export function useChatSections(listed: ProjectGroupData[], recents: Thread[]) {
  const sections = useStore((s) => s.prefs.sidebarSections ?? EMPTY_SECTIONS);
  const places = useStore((s) => s.prefs.projectSection ?? EMPTY_MAP);
  const chatSection = useStore((s) => s.chatSection ?? EMPTY_MAP);
  const manual = useStore((s) => (s.prefs.chatSort ?? DEFAULT_PREFS.chatSort) === 'manual');
  const chatOrder = useStore((s) => s.prefs.chatOrder ?? NO_ORDER);
  return useMemo(() => {
    const { members, filed } = splitBySection(sections, chatSection, recents);
    const groups = withoutFiled(listed, filed);
    const bySection = sectionedGroups(groups, sections, places);
    const views: SectionView[] = sections.map((section) => {
      const chats = members.get(section.id)!;
      if (manual) sortManual(chats, chatOrder[sectionKey(section.id)] ?? [], (t) => t.id);
      return {
        section,
        chats,
        projects: bySection.find((x) => x.section?.id === section.id)!.items,
        holdsProjects: Object.values(places).includes(section.id),
      };
    });
    return {
      views,
      listed: groups,
      // the projects in no section
      loose: bySection.find((x) => !x.section)?.items ?? [],
      recents: filed.size ? recents.filter((t) => !filed.has(t.id)) : recents,
    };
  }, [sections, places, chatSection, manual, chatOrder, listed, recents]);
}

/** The chats next and previous chat step through: the sections stand above Projects, and a chat counts at its first place. */
export function useShortcutChats(groups: ProjectGroupData[], recents: Thread[]): { threads: Thread[] }[] {
  const { views } = useChatSections(groups, recents);
  // "In one list" and "By machine" draw no projects in a section: those chats are stepped through where the lists have them
  const chatsOnly = useSidebarOrganize() !== 'project';
  const sectioned = views.map((v) => ({ threads: [...v.chats, ...(chatsOnly ? [] : v.projects.flatMap((g) => g.threads))] }));
  return [...sectioned, ...groups, { threads: recents }];
}
