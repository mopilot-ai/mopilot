// A terminal pane handed from one tab to another: the mark that keeps its view and shell alive across the move, and what the tabs are afterwards.

import { dropPane, leaf, panesOf, type PaneDrop, type PaneNode } from './terminalLayout';

/** What a surface with terminal tabs (the side pane, the bottom panel) does for a pane drag. */
export type PaneMoves = {
  surface: 'side' | 'bottom';
  /** the tab shown now */
  front(): string;
  /** shows that tab; nothing for one that is gone */
  open(tab: string): void;
  /** where the tab's shells run ('' this Mac): a pane never goes to a tab of another computer, which keeps it for a restart */
  machineOf(tab: string): string;
  layoutOf(tab: string): PaneNode | null;
  move(from: string, pane: string, drop: PaneDrop): void;
};

const moving = new Set<string>();
const parked = new Map<string, unknown>();

/** Whether this pane is on its way to another tab: its view parks instead of ending its shell. */
export const isMoving = (pane: string) => moving.has(pane);
export const park = (pane: string, held: unknown) => void parked.set(pane, held);

/** What the pane's earlier view parked, once. The mark stays until this task ends: Strict Mode mounts a new view twice. */
export function adopt<T>(pane: string): T | undefined {
  const held = parked.get(pane) as T | undefined;
  if (held) {
    parked.delete(pane);
    queueMicrotask(() => moving.delete(pane));
  }
  return held;
}

/** How a surface's terminal tabs keep their panes. */
export type TabPanes<T> = {
  layout(tab: T): PaneNode | undefined;
  focused(tab: T): string | undefined;
  set(tab: T, layout: PaneNode, focused: string): T;
  /** a new tab like `source` for a pane leaving it */
  fresh(source: T): T;
};

/**
 * The tabs after `pane` of tab `from` is dropped: the pane beside another or in a new tab right after its old one, and a
 * tab whose last pane left gone. `front` is the tab that now has it. Null for a drop that changes nothing.
 */
export function movedTabs<T extends { id: string }>(
  tabs: readonly T[],
  from: string,
  pane: string,
  drop: PaneDrop,
  of: TabPanes<T>,
): { tabs: T[]; front: string } | null {
  const layoutOf = (t: T) => of.layout(t) ?? leaf(t.id);
  const source = tabs.find((t) => t.id === from);
  const target = drop.tab === null ? null : tabs.find((t) => t.id === drop.tab);
  if (!source || target === undefined) return null;
  const next = dropPane(layoutOf(source), target && layoutOf(target), from, pane, drop);
  if (!next) return null;
  const left = (rest: PaneNode) => {
    const focused = of.focused(source);
    return of.set(source, rest, focused && panesOf(rest).includes(focused) ? focused : panesOf(rest)[0]);
  };
  const to = target ? of.set(target, next.to, pane) : of.set(of.fresh(source), next.to, pane);
  const out = tabs.flatMap((t) => {
    if (t.id === to.id) return [to];
    if (t.id !== from) return [t];
    const kept = next.from ? [left(next.from)] : [];
    return target ? kept : [...kept, to];
  });
  // a pane leaving its tab takes its view and shell along
  if (to.id !== from) moving.add(pane);
  return { tabs: out, front: to.id };
}
