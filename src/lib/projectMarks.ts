// A saved project's mark (pref projectMarks): an emoji, a colour or both, kept by the project's id so that a rename or a move keeps it.
import { samePath } from './paths';
import { CONNECTION_COLORS, type ConnectionColor } from '../../shared/connectionColors.mjs';

export type ProjectMark = { emoji?: string; color?: ConnectionColor };
type Marks = Record<string, { emoji?: string; color?: string }>;
/** A group of the sidebar answers to its id and the ids of the saved aliases it stands for. */
type Ids = readonly (string | null | undefined)[];

const graphemes = new Intl.Segmenter();
/** The first whole character a person sees, in any script. */
export const firstGrapheme = (text: string): string => graphemes.segment(text.trim())[Symbol.iterator]().next().value?.segment ?? '';

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;
/** The emoji `text` starts with, or '' when it starts with none. */
export function emojiOf(text: string): string {
  const first = firstGrapheme(text);
  return EMOJI.test(first) ? first : '';
}

/** `ids` and then the saved projects on the same folder as one of them: the sidebar shows those as one row. */
export function sharedFolderIds(saved: readonly { id: string; roots?: { path: string }[] }[], ids: Ids): Ids {
  const folders = saved.filter((p) => ids.includes(p.id)).flatMap((p) => p.roots?.slice(0, 1) ?? []);
  const shared = saved.filter((p) => folders.some((f) => p.roots?.[0] && samePath(f.path, p.roots[0].path)));
  return [...ids, ...shared.map((p) => p.id)];
}

/** The mark of the first of `ids` that has one, or null; what is stored and is not a mark is left out. */
export function projectMarkOf(marks: Marks | undefined, ids: Ids): ProjectMark | null {
  for (const id of ids) {
    if (!id || !marks || !Object.hasOwn(marks, id)) continue;
    const emoji = emojiOf(String(marks[id].emoji ?? ''));
    const color = CONNECTION_COLORS.find((c) => c === marks[id].color);
    if (emoji || color) return { ...(emoji && { emoji }), ...(color && { color }) };
  }
  return null;
}

/** The map without any of `ids`: the map itself when it has none of them. */
export function withoutProjectMarks(marks: Marks | undefined, ids: Ids): Marks {
  const before = marks ?? {};
  if (!ids.some((id) => id && Object.hasOwn(before, id))) return before;
  return Object.fromEntries(Object.entries(before).filter(([id]) => !ids.includes(id)));
}

/** The map with `mark` kept under the row's id and every alias it stands for, so that any of them finds it; an empty mark removes it. */
export function withProjectMark(marks: Marks | undefined, id: string, aliases: Ids, mark: ProjectMark): Marks {
  const rest = withoutProjectMarks(marks, [id, ...aliases]);
  return mark.emoji || mark.color ? { ...rest, ...Object.fromEntries([id, ...aliases].map((each) => [each!, mark])) } : rest;
}
