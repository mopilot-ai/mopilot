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
