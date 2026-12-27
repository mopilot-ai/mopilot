// The Chats home as sections (design-v2 6.1): Needs input, then the projects (or Working and Done), each with its window, quiet fold and "Show more"; pure, so the list only draws what this says.
import { chatWindow, PROJECT_FIRST, PROJECT_STEP, type WindowFoot } from './chatWindow';
import { rowProject, sectionByProject, sectionByState } from './chatStates';
import { NEEDS_FIRST, foldOtherProjects, onComputer, splitQuiet, type RowChat } from './homeRows';
import type { HomeLayout } from '../homeLayout';

type Chat = RowChat & Parameters<typeof sectionByProject>[0][number];

export type PlanSection<T> = {
  key: string;
  /** The header words: the project name, "Needs input", "Working" or "Done"; none for the one list of a computer that is away. */
  title: string | null;
  /** The computer behind a project's name, only with two or more computers. */
  hint?: string;
  /** "Review" is offered: two or more chats wait. */
  review?: boolean;
  rows: T[];
  /** Show more / Show less under the rows. */
  foot: WindowFoot;
  /** Where "Show more" stores what it revealed. */
  more: number;
  /** The chats idle for days, folded behind "Quiet (N)" until opened. */
  quiet: { count: number; open: boolean; rows: T[] } | null;
};

export type HomePlan<T> = {
  sections: PlanSection<T>[];
  /** Projects folded behind "Other projects (N)"; their sections show once it is open. */
  other: { count: number; open: boolean; sections: PlanSection<T>[] } | null;
  /** Every chat the list shows, in order: what Review and the screen reader walk. */
  listed: T[];
  nested: Map<string, T[]>;
  labelOf: (chat: T) => string;
};

export type PlanInput<T> = {
  chats: T[];
  layout: HomeLayout;
  /** The computer the list is narrowed to, or null for all. */
  computer: string | null;
  search: string;
  now: number;
  offline: boolean;
  /** `revealed` of the folds: Show more counts, and 1 for an open quiet fold or "Other projects". */
  revealed: Record<string, number>;
  /** Names the computer a project's chats run on; absent with one computer. */
  computerName?: (chat: T) => string | undefined;
};

/** The key a quiet fold and "Other projects" keep their open state under. */
export const quietKey = (key: string) => `quiet:${key}`;
export const OTHER_KEY = 'other';
const ALL = Number.POSITIVE_INFINITY;

export function planHome<T extends Chat>(input: PlanInput<T>): HomePlan<T> {
  const { layout, search, now, offline, revealed } = input;
  const chats = onComputer(input.chats, input.computer);
  const searching = search.trim() !== '';
  const open = (key: string) => (revealed[key] ?? 0) > 0;
  const hasFamily = (nested: Map<string, T[]>) => (chat: T) => nested.has(chat.id);

  const section = (
    nested: Map<string, T[]>,
    key: string,
    title: string | null,
    rows: T[],
    o: { first: number; step: number; review?: boolean; hint?: string; quiet?: boolean },
  ): PlanSection<T> => {
    const split = o.quiet && !searching ? splitQuiet(rows, hasFamily(nested), now) : { live: rows, quiet: [] as T[] };
    const window = searching ? null : chatWindow(split.live, o.first, o.step, revealed[key] ?? 0);
    return {
      key,
      title,
      hint: o.hint,
      review: o.review,
      rows: window?.visible ?? split.live,
      foot: window?.foot ?? null,
      more: window?.more ?? 0,
      quiet: split.quiet.length ? { count: split.quiet.length, open: open(quietKey(key)), rows: split.quiet } : null,
    };
  };

  const needsOf = (nested: Map<string, T[]>, needs: T[]) =>
    needs.length ? [section(nested, 'needs', 'Needs input', needs, { first: NEEDS_FIRST, step: ALL, review: needs.length > 1 })] : [];
  const finish = (
    sections: PlanSection<T>[],
    other: HomePlan<T>['other'],
    nested: Map<string, T[]>,
    labelOf: (c: T) => string,
  ): HomePlan<T> => ({
    sections,
    other,
    nested,
    labelOf,
    listed: [...sections, ...(other?.open ? other.sections : [])].flatMap((s) => [...s.rows, ...(s.quiet?.open ? s.quiet.rows : [])]),
  });

  if (layout === 'project') {
    const by = sectionByProject(chats, search, now, offline);
    const needs = needsOf(by.nested, by.needs);
    const projects = by.projects.map((p) =>
      section(by.nested, p.key, p.name, p.chats, {
        first: PROJECT_FIRST,
        step: PROJECT_STEP,
        quiet: true,
        hint: input.computerName?.(p.chats[0]),
      }),
    );
    // a search shows every match: nothing folds into Other projects
    const folded = searching
      ? { shown: projects, other: [] }
      : foldOtherProjects(
          projects.map((p) => ({ ...p, chats: p.rows })),
          now,
        );
    const shownKeys = new Set(folded.shown.map((p) => p.key));
    const shown = projects.filter((p) => shownKeys.has(p.key));
    const hidden = projects.filter((p) => !shownKeys.has(p.key));
    return finish(
      [...needs, ...shown],
      hidden.length ? { count: hidden.length, open: open(OTHER_KEY), sections: hidden } : null,
      by.nested,
      by.labelOf,
    );
  }
  const by = sectionByState(chats, search, now, offline);
  // away from the computer no state is claimed: one list, as it was read
  if (by.all)
    return finish(by.all.length ? [section(by.nested, 'all', null, by.all, { first: ALL, step: ALL })] : [], null, by.nested, by.labelOf);
  return finish(
    [
      ...needsOf(by.nested, by.needs),
      ...(by.working.length ? [section(by.nested, 'working', 'Working', by.working, { first: PROJECT_FIRST, step: PROJECT_STEP })] : []),
      // the last section is not folded: nothing under it has to stay in reach, and "Load more chats" follows it
      ...(by.done.length ? [section(by.nested, 'done', 'Done', by.done, { first: ALL, step: ALL })] : []),
    ],
    null,
    by.nested,
    by.labelOf,
  );
}

/**
 * The project a row names before its fact: in By state, not under its own header in By project. In Needs input, in either layout,
 * a question stands alone, and a chat that sends none names its project ("Waiting for you" is what the header has said).
 */
export const factProject = (o: { layout: HomeLayout; needs: boolean; asks: boolean }, label: string | undefined) =>
  (o.needs ? !o.asks : o.layout === 'state') ? rowProject(label) : undefined;

/** Titles that share their first 28 characters with another in the section take two lines. */
export function sharedStarts(rows: { id: string; title?: string }[]): Set<string> {
  const seen = new Map<string, string[]>();
  for (const row of rows) {
    const head = (row.title ?? '').trim().slice(0, 28).toLowerCase();
    if (head) seen.set(head, [...(seen.get(head) ?? []), row.id]);
  }
  return new Set([...seen.values()].filter((ids) => ids.length > 1).flat());
}
