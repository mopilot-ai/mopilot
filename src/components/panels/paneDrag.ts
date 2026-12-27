// Dragging a terminal pane by its handle: where it would go (beside a pane, into a tab, a tab of its own), shown as it moves.

import { startPressDrag, type DragPress } from '../../lib/pressDrag';
import { dropPane, nearestSide, panesOf, type PaneDrop, type PaneSide } from '../../lib/terminalLayout';
import type { PaneMoves } from '../../lib/terminalHandover';

export type { PaneMoves };

/** How long the pointer rests on a tab's name before that tab opens. */
export const OPEN_AFTER_MS = 500;

type Box = { left: number; top: number; width: number; height: number };
type Target = { drop: PaneDrop; box: Box } | { open: string } | null;

const half = (r: Box, side: PaneSide): Box => ({
  left: side === 'right' ? r.left + r.width / 2 : r.left,
  top: side === 'down' ? r.top + r.height / 2 : r.top,
  width: side === 'left' || side === 'right' ? r.width / 2 : r.width,
  height: side === 'up' || side === 'down' ? r.height / 2 : r.height,
});

/** What a drop at this point would do for `pane` of tab `from`. */
export function paneTarget(moves: PaneMoves, from: string, pane: string, x: number, y: number): Target {
  const at = document.elementFromPoint(x, y);
  if (!at) return null;
  const sameMachine = (tab: string) => moves.machineOf(tab) === moves.machineOf(from);
  const can = (drop: PaneDrop) => {
    if (drop.tab !== null && !sameMachine(drop.tab)) return false;
    const source = moves.layoutOf(from);
    return !!source && !!dropPane(source, drop.tab === null ? null : moves.layoutOf(drop.tab), from, pane, drop);
  };
  const over = at.closest<HTMLElement>(`.term-split[data-surface="${moves.surface}"] [data-pane]`);
  if (over) {
    const r = over.getBoundingClientRect();
    const side = nearestSide((x - r.left) / (r.width || 1), (y - r.top) / (r.height || 1));
    const drop = { tab: over.closest<HTMLElement>('.term-split')!.dataset.tab!, pane: over.dataset.pane!, side };
    return can(drop) ? { drop, box: half(r, side) } : null;
  }
  const strip = at.closest<HTMLElement>(`[data-term-strip="${moves.surface}"]`);
  if (!strip) return null;
  const name = at.closest<HTMLElement>('[data-term-tab]');
  if (name) {
    const tab = name.dataset.termTab!;
    if (tab === from || !sameMachine(tab)) return null;
    if (tab !== moves.front()) return { open: tab };
    const layout = moves.layoutOf(tab);
    const drop = layout && { tab, pane: panesOf(layout).at(-1)!, side: 'right' as const };
    return drop && can(drop) ? { drop, box: name.getBoundingClientRect() } : null;
  }
  // the free end of the strip: past its tabs, not on a button
  if (at.closest('button, [role="button"]') || !can({ tab: null })) return null;
  const tabs = strip.querySelectorAll<HTMLElement>('[data-term-tab], .tb-tab, .bottom-tab');
  const last = tabs[tabs.length - 1]?.getBoundingClientRect();
  const r = strip.getBoundingClientRect();
  if (last && x < last.right) return null;
  return { drop: { tab: null }, box: { left: last ? last.right + 4 : r.left, top: r.top + 4, width: 72, height: r.height - 8 } };
}

/** Starts a drag from a pane's handle. Escape, or a release anywhere else, changes nothing. */
export function startPaneDrag(press: DragPress, moves: PaneMoves, from: string, pane: string): (() => void) | null {
  const started = moves.front();
  const hint = document.createElement('div');
  hint.className = 'term-drop-hint';
  hint.hidden = true;
  let drop: PaneDrop | null = null;
  let waiting: { tab: string; timer: ReturnType<typeof setTimeout> } | null = null;
  const rest = () => {
    clearTimeout(waiting?.timer);
    waiting = null;
  };
  return startPressDrag(
    press,
    (x, y) => {
      if (!hint.isConnected) document.body.append(hint);
      const target = paneTarget(moves, from, pane, x, y);
      drop = target && 'drop' in target ? target.drop : null;
      hint.hidden = !drop;
      if (target && 'box' in target)
        for (const key of ['left', 'top', 'width', 'height'] as const) hint.style[key] = `${target.box[key]}px`;
      const open = target && 'open' in target ? target.open : null;
      if (open === (waiting?.tab ?? null)) return;
      rest();
      if (open) waiting = { tab: open, timer: setTimeout(() => moves.open(open), OPEN_AFTER_MS) };
    },
    (dropped) => {
      rest();
      hint.remove();
      if (dropped && drop) moves.move(from, pane, drop);
      else if (moves.front() !== started) moves.open(started);
    },
  );
}
