// The sidebar's sections hold saved projects and chats: a listed top-level chat has one home, the section its meta `section` names while that section exists, else its project or Recents.
import { recordValue } from '../../shared/recordProperties.mjs';

export interface SidebarSection {
  id: string;
  name: string;
}

/** The key a section keeps its collapse and its manual chat order under. */
export const sectionKey = (id: string) => `@section:${id}`;
/** The section a list's order key names, or null for a project's list, Recents and the one list. */
export const sectionOfKey = (key: string) => (key.startsWith('@section:') ? key.slice('@section:'.length) : null);

/** The section a chat is filed in; an id no section has (removed here or in another window) counts as none. */
export function sectionOfChat(sections: readonly SidebarSection[], map: Readonly<Record<string, string>>, chatId: string): string | null {
  const id = recordValue(map, chatId);
  return id && sections.some((s) => s.id === id) ? id : null;
}

export const sectionNameOf = (sections: readonly SidebarSection[], map: Readonly<Record<string, string>>, chatId: string) => {
  const id = sectionOfChat(sections, map, chatId);
  return id ? sections.find((s) => s.id === id)!.name : undefined;
};

/** The top-level chats of each section, in the order `roots` has them; `filed` is every one that left its project and Recents. */
export function splitBySection<T extends { id: string }>(
  sections: readonly SidebarSection[],
  map: Readonly<Record<string, string>>,
  roots: readonly T[],
) {
  const members = new Map<string, T[]>(sections.map((s) => [s.id, []]));
  const filed = new Set<string>();
  for (const chat of roots) {
    const id = sectionOfChat(sections, map, chat.id);
    if (!id) continue;
    members.get(id)!.push(chat);
    filed.add(chat.id);
  }
  return { members, filed };
}

/** Projects without their filed chats; one that had chats and lists none now is marked. Untouched ones stay as they are. */
export function withoutFiled<G extends { threads: { id: string }[] }>(
  groups: readonly G[],
  filed: ReadonlySet<string>,
): (G & { allFiled?: boolean })[] {
  return groups.map((group) => {
    const threads = group.threads.filter((t) => !filed.has(t.id));
    if (threads.length === group.threads.length) return group;
    return { ...group, threads, allFiled: threads.length === 0 };
  });
}

/** Projects grouped under user sections (unsectioned first), as in the official sidebar. */
export function sectionedGroups<T extends { id: string | null }>(
  groups: T[],
  sections: { id: string; name: string }[],
  map: Record<string, string>,
) {
  const out: { section: { id: string; name: string } | null; items: T[] }[] = [
    { section: null, items: groups.filter((g) => !g.id || !map[g.id] || !sections.some((x) => x.id === map[g.id!])) },
  ];
  for (const sec of sections) out.push({ section: sec, items: groups.filter((g) => g.id && map[g.id] === sec.id) });
  return out.filter((x) => x.section || x.items.length);
}

export function sortManual<T>(items: T[], order: string[], key: (item: T) => string) {
  const rank = new Map(order.map((id, i) => [id, i]));
  // New chats stay at the top; existing rows retain their order.
  return items.sort((a, b) => (rank.get(key(a)) ?? -1) - (rank.get(key(b)) ?? -1));
}
