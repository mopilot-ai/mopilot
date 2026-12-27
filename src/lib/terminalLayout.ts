// A terminal tab's split panes: a binary tree of panes, each a shell under its own stable id, and its pure edits.

import type { TerminalPaneNode } from '../../shared/model/window';

/** The layout: one shell per leaf, under an id kept for its whole life (its pty's id, which agents' terminal tools and restore address). */
export type PaneNode = TerminalPaneNode;
export type PaneLeaf = Extract<PaneNode, { pane: string }>;
/** Two panes side by side (`row`, a vertical divider) or stacked (`column`), `ratio` of the space going to `a`. */
export type PaneSplit = Extract<PaneNode, { dir: string }>;

/** No pane is drawn narrower than this share of its split. */
export const MIN_RATIO = 0.1;
/** How deep a saved layout may nest (a tab never needs more panes than this allows). */
const MAX_DEPTH = 8;

export const isLeaf = (n: PaneNode): n is PaneLeaf => 'pane' in n;
export const leaf = (pane: string): PaneLeaf => ({ pane });
export const clampRatio = (r: number) => Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, Number.isFinite(r) ? r : 0.5));

/** The panes left to right, top to bottom: focus moves through them in this order. */
export function panesOf(n: PaneNode): string[] {
  return isLeaf(n) ? [n.pane] : [...panesOf(n.a), ...panesOf(n.b)];
}

/** The same arrangement with other shells: `idOf` names the one that takes each pane's place. */
export const withPanes = (n: PaneNode, idOf: (pane: string) => string): PaneNode =>
  isLeaf(n) ? leaf(idOf(n.pane)) : { ...n, a: withPanes(n.a, idOf), b: withPanes(n.b, idOf) };

/** `pane` split in two along `dir`, the new pane `added` after it (right of it or below it), each taking half. */
export function splitPane(n: PaneNode, pane: string, dir: PaneSplit['dir'], added: string): PaneNode {
  if (isLeaf(n)) return n.pane === pane ? { dir, a: n, b: leaf(added), ratio: 0.5 } : n;
  const a = splitPane(n.a, pane, dir, added);
  const b = a === n.a ? splitPane(n.b, pane, dir, added) : n.b;
  return a === n.a && b === n.b ? n : { ...n, a, b };
}

/** The layout without `pane`, its sibling taking its place; null when it was the only pane. */
export function closePane(n: PaneNode, pane: string): PaneNode | null {
  if (isLeaf(n)) return n.pane === pane ? null : n;
  const a = closePane(n.a, pane);
  if (a !== n.a) return a ? { ...n, a } : n.b;
  const b = closePane(n.b, pane);
  if (b !== n.b) return b ? { ...n, b } : n.a;
  return n;
}

/** The split at `path` (a string of 'a'/'b' steps from the root) with a new ratio; the layout as it was for a path that leads to no split. */
export function setRatio(n: PaneNode, path: string, ratio: number): PaneNode {
  if (isLeaf(n)) return n;
  if (!path) return { ...n, ratio: clampRatio(ratio) };
  const side = path[0] as 'a' | 'b';
  const child = setRatio(n[side], path.slice(1), ratio);
  return child === n[side] ? n : { ...n, [side]: child };
}

/** The pane `step` places after `pane` in reading order, wrapping around; the first pane when `pane` is not in the layout. */
export function stepPane(n: PaneNode, pane: string, step: number): string {
  const all = panesOf(n);
  const at = all.indexOf(pane);
  if (at < 0) return all[0];
  return all[(((at + step) % all.length) + all.length) % all.length];
}

/** A layout read back from disk, or null for anything that is not one: ids are strings, used once, and the tree is bounded. */
export function parseLayout(raw: unknown, depth = 0, seen = new Set<string>()): PaneNode | null {
  if (!raw || typeof raw !== 'object' || depth > MAX_DEPTH) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.pane === 'string') {
    if (!r.pane || seen.has(r.pane)) return null;
    seen.add(r.pane);
    return leaf(r.pane);
  }
  if (r.dir !== 'row' && r.dir !== 'column') return null;
  const a = parseLayout(r.a, depth + 1, seen);
  const b = a && parseLayout(r.b, depth + 1, seen);
  return a && b ? { dir: r.dir, a, b, ratio: clampRatio(r.ratio as number) } : null;
}

/** The side of a pane another is put on. */
export type PaneSide = 'left' | 'right' | 'up' | 'down';

/** `added` (a pane not in the layout) beside `target`, on that side, each taking half; the layout as it was for no such target. */
export function putBeside(n: PaneNode, target: string, added: string, side: PaneSide): PaneNode {
  const dir = side === 'left' || side === 'right' ? 'row' : 'column';
  const first = side === 'left' || side === 'up';
  if (isLeaf(n)) return n.pane === target ? { dir, a: first ? leaf(added) : n, b: first ? n : leaf(added), ratio: 0.5 } : n;
  const a = putBeside(n.a, target, added, side);
  const b = a === n.a ? putBeside(n.b, target, added, side) : n.b;
  return a === n.a && b === n.b ? n : { ...n, a, b };
}

/** Whether a split would allow this layout: no pane under the smallest share of the tab, and shallow enough to be kept. */
export function fits(n: PaneNode): boolean {
  const small = MIN_RATIO - 1e-9;
  return !!parseLayout(n) && Object.values(paneRects(n).panes).every((b) => b.w >= small && b.h >= small);
}

/** Where a dragged pane is dropped: beside a pane of a tab, or (tab null) into a new tab of its own. */
export type PaneDrop = { tab: string; pane: string; side: PaneSide } | { tab: null };

/**
 * A pane taken out of `from` and put where `drop` says (`into`: that tab's layout). What each tab has afterwards, `from`
 * null when its last pane left; null for a drop that changes nothing (no such pane or target, or one too small).
 */
export function dropPane(
  from: PaneNode,
  into: PaneNode | null,
  fromTab: string,
  pane: string,
  drop: PaneDrop,
): { from: PaneNode | null; to: PaneNode } | null {
  if (!panesOf(from).includes(pane)) return null;
  const rest = closePane(from, pane);
  // the only pane is its tab already
  if (drop.tab === null) return rest && { from: rest, to: leaf(pane) };
  const same = drop.tab === fromTab;
  const base = same ? rest : into;
  if (!base || drop.pane === pane || !panesOf(base).includes(drop.pane)) return null;
  const to = putBeside(base, drop.pane, pane, drop.side);
  if (!fits(to) || (same && JSON.stringify(to) === JSON.stringify(from))) return null;
  return { from: same ? to : rest, to };
}

/**
 * The pane moved one place to `side` without a mouse: beyond the pane next to it there, or, at none, along that whole
 * side of the tab. The layout as it was when it stands there already or would be too small.
 */
export function movePane(n: PaneNode, pane: string, side: PaneSide): PaneNode {
  const rest = closePane(n, pane);
  const at = paneRects(n).panes[pane];
  if (!rest || !at) return n;
  const across = side === 'left' || side === 'right';
  const back = side === 'left' || side === 'up';
  const [p, size, o, span] = across ? (['x', 'w', 'y', 'h'] as const) : (['y', 'h', 'x', 'w'] as const);
  const near = Object.entries(paneRects(n).panes).find(
    ([id, b]) =>
      id !== pane &&
      Math.abs(back ? b[p] + b[size] - at[p] : at[p] + at[size] - b[p]) < 1e-9 &&
      b[o] < at[o] + at[span] - 1e-9 &&
      at[o] < b[o] + b[span] - 1e-9,
  );
  if (near) {
    const next = putBeside(rest, near[0], pane, side);
    return fits(next) ? next : n;
  }
  // at that edge: it takes the whole side, unless it has it already
  if (at[span] > 1 - 1e-9) return n;
  const dir = across ? 'row' : 'column';
  const next: PaneNode = { dir, a: back ? leaf(pane) : rest, b: back ? rest : leaf(pane), ratio: 0.5 };
  return fits(next) ? next : n;
}

/** The side of a box (x, y in 0..1 of it) a point is nearest to. */
export function nearestSide(x: number, y: number): PaneSide {
  const d: [number, PaneSide][] = [
    [x, 'left'],
    [1 - x, 'right'],
    [y, 'up'],
    [1 - y, 'down'],
  ];
  return d.reduce((best, next) => (next[0] < best[0] ? next : best))[1];
}

/** A share of the tab's area, each side 0..1. */
export type PaneBox = { x: number; y: number; w: number; h: number };
/** A divider: the split it resizes (its path) and the box that split fills. */
export type PaneDivider = { path: string; dir: PaneSplit['dir']; box: PaneBox; ratio: number };

/**
 * Where each pane and divider is drawn. The panes are laid out flat, each by its own key, rather than nested: a pane whose
 * split changes keeps its place in the tree of elements, so its terminal (and its shell) is never mounted again.
 */
export function paneRects(n: PaneNode, box: PaneBox = { x: 0, y: 0, w: 1, h: 1 }, path = '') {
  const panes: Record<string, PaneBox> = {};
  const dividers: PaneDivider[] = [];
  const walk = (node: PaneNode, b: PaneBox, p: string) => {
    if (isLeaf(node)) {
      panes[node.pane] = b;
      return;
    }
    dividers.push({ path: p, dir: node.dir, box: b, ratio: node.ratio });
    const [a, rest] =
      node.dir === 'row'
        ? [
            { ...b, w: b.w * node.ratio },
            { ...b, x: b.x + b.w * node.ratio, w: b.w * (1 - node.ratio) },
          ]
        : [
            { ...b, h: b.h * node.ratio },
            { ...b, y: b.y + b.h * node.ratio, h: b.h * (1 - node.ratio) },
          ];
    walk(node.a, a, `${p}a`);
    walk(node.b, rest, `${p}b`);
  };
  walk(n, box, path);
  return { panes, dividers };
}
