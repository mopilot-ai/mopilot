// A terminal tab split into panes: each pane a shell under its own stable id, drawn flat so a split never restarts one; the
// split, close and focus shortcuts, divider drags, and the lines a pane keeps for a restore.
import { useEffect, useRef } from 'react';
import type { Terminal } from '@xterm/xterm';
import { TermView, type Tab } from './TerminalPanel';
import { startPaneDrag, type PaneMoves } from './paneDrag';
import { closeTerminals, noteEnded } from '../../lib/terminalClose';
import {
  clampRatio,
  closePane,
  isLeaf,
  leaf,
  movePane,
  paneRects,
  panesOf,
  setRatio,
  splitPane,
  stepPane,
  type PaneBox,
  type PaneDivider,
  type PaneNode,
  type PaneSide,
} from '../../lib/terminalLayout';
import { startEdgeDrag } from '../../lib/edgeDrag';

/** The lines a pane keeps for a restore. */
export const KEPT_LINES = 1000;
/** The actions a split tab takes, by key or as a menu's workspace shortcut. */
export const SPLIT_ACTIONS = new Set([
  'split-terminal-right',
  'split-terminal-down',
  'close-terminal-pane',
  'next-terminal-pane',
  'prev-terminal-pane',
  'move-terminal-pane-left',
  'move-terminal-pane-right',
  'move-terminal-pane-up',
  'move-terminal-pane-down',
]);

/** The terminal's own lines (not a full-screen program's screen), as plain text, the last KEPT_LINES of them. */
export function terminalLines(term: Pick<Terminal, 'buffer'>, max = KEPT_LINES): string {
  const buf = term.buffer.normal;
  const lines: string[] = [];
  for (let i = Math.max(0, buf.length - max); i < buf.length; i++) lines.push(buf.getLine(i)?.translateToString(true) ?? '');
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.join('\n');
}

/**
 * What a restored pane shows before its new shell starts: the earlier shell's lines, dimmed, then one line saying they are
 * from before; `missing` is the tab's folder that is gone, so the shell started in `cwd` instead.
 */
export function restoredText(text: string, folder: string, gone?: string) {
  // a folder's name is shown, never run: a control character in it (ESC) must not reach the terminal as a sequence
  const plain = (v: string) => v.replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
  const cwd = plain(folder);
  const missing = gone && plain(gone);
  const note = missing
    ? `restored after restart: ${missing} no longer exists, so this new shell started in ${cwd}`
    : `restored after restart: a new shell in ${cwd}; nothing was run again`;
  const before = text ? `\x1b[2m${text.replace(/\n/g, '\r\n')}\x1b[0m\r\n` : '';
  return `${before}\x1b[2m── ${note} ──\x1b[0m\r\n`;
}

/** The tab a pane's view runs: the tab itself for its first pane; another pane is a new shell in the tab's folder, on its machine for a machine's tab. */
export function paneTab(tab: Tab, pane: string): Tab {
  if (pane === tab.id) return tab;
  return { id: pane, cwd: tab.cwd, title: tab.title, ...(tab.where ? { where: tab.where, command: tab.command } : {}) };
}

/** A new pane's id: its own pty's, never the tab's. */
const newPane = () => `term-${crypto.randomUUID()}`;

/**
 * The split, close or focus action `id` for the layout with `focused` in focus: the new layout and focus, or `close` when
 * the last pane closes (the tab closes with it).
 */
export function applyPaneAction(
  layout: PaneNode,
  focused: string,
  id: string,
  make = newPane,
): { layout: PaneNode; focused: string } | 'close' {
  const pane = panesOf(layout).includes(focused) ? focused : panesOf(layout)[0];
  switch (id) {
    case 'split-terminal-right':
    case 'split-terminal-down': {
      const added = make();
      return { layout: splitPane(layout, pane, id === 'split-terminal-right' ? 'row' : 'column', added), focused: added };
    }
    case 'close-terminal-pane': {
      const rest = closePane(layout, pane);
      if (!rest) return 'close';
      // focus goes to the pane that took its place: the one before it in reading order, else the first
      const all = panesOf(layout);
      const before = all[all.indexOf(pane) - 1];
      return { layout: rest, focused: before && panesOf(rest).includes(before) ? before : panesOf(rest)[0] };
    }
    case 'move-terminal-pane-left':
    case 'move-terminal-pane-right':
    case 'move-terminal-pane-up':
    case 'move-terminal-pane-down':
      return { layout: movePane(layout, pane, id.slice('move-terminal-pane-'.length) as PaneSide), focused: pane };
    default:
      return { layout, focused: stepPane(layout, pane, id === 'prev-terminal-pane' ? -1 : 1) };
  }
}

const pct = (n: number) => `${n * 100}%`;
const paneStyle = (b: PaneBox) => ({ left: pct(b.x), top: pct(b.y), width: pct(b.w), height: pct(b.h) });
const dividerStyle = (d: PaneDivider) =>
  d.dir === 'row'
    ? { left: pct(d.box.x + d.box.w * d.ratio), top: pct(d.box.y), height: pct(d.box.h) }
    : { top: pct(d.box.y + d.box.h * d.ratio), left: pct(d.box.x), width: pct(d.box.w) };

/** Places the panes and dividers in `el` for `layout` straight on the page, as a divider drag shows each frame. */
export function placeAll(el: HTMLElement, layout: PaneNode) {
  const { panes, dividers } = paneRects(layout);
  for (const node of el.querySelectorAll<HTMLElement>('[data-pane]')) {
    const b = panes[node.dataset.pane!];
    if (b) Object.assign(node.style, paneStyle(b));
  }
  for (const d of dividers) {
    const node = el.querySelector<HTMLElement>(`[data-path="${d.path}"]`);
    if (node) Object.assign(node.style, dividerStyle(d));
  }
}

export function TerminalSplit({
  tab,
  layout = leaf(tab.id),
  focused = tab.id,
  visible,
  onLayout,
  onExit,
  onPaneExit,
  onClose,
  restored,
  onTerminal,
  moves,
  unasked = (change) => change(),
  asked,
}: {
  tab: Tab;
  layout?: PaneNode;
  focused?: string;
  visible: boolean;
  /** the tab's new layout and focused pane */
  onLayout: (layout: PaneNode, focused: string) => void;
  /** the last pane's shell exited, and its command leaves nothing to read (Tab.keep) */
  onExit: (code: number) => void;
  /** any pane's shell exited, the last one's included (a sign-in tab's first pane may end while the tab stays split) */
  onPaneExit?: (pane: string) => void;
  /** the last pane was closed (Close terminal pane): the tab goes too */
  onClose: () => void;
  /** each restored pane's text (restoredText), by pane id */
  restored?: Record<string, string>;
  onTerminal?: (pane: string, term: Terminal | null) => void;
  /** its surface's tabs, for a pane dragged by its handle (none: no handle) */
  moves?: PaneMoves;
  /** makes a change nobody asked for, and whether the person asked for this tab: only then its terminal takes the keyboard */
  unasked?: (change: () => void) => void;
  asked?: () => boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);
  // a pane's drag ends with its tab's panes only if they go; it outlives a switch to another tab
  const stopMove = useRef<(() => void) | null>(null);
  useEffect(() => () => stopMove.current?.(), []);
  const now = useRef({ layout, focused });
  now.current = { layout, focused };
  const act = (id: string) => {
    const next = applyPaneAction(now.current.layout, now.current.focused, id);
    // the last pane takes the tab with it: its owner asks about a running command
    if (next === 'close') return onClose();
    const apply = () => {
      now.current = next;
      onLayout(next.layout, next.focused);
    };
    if (id !== 'close-terminal-pane') return apply();
    // the pane that has focus is the one that goes
    const ids = panesOf(now.current.layout);
    void closeTerminals([ids.includes(now.current.focused) ? now.current.focused : ids[0]], apply);
  };
  const actRef = useRef(act);
  actRef.current = act;
  // a native menu key (⇧⌘D is a menu's) reaches the terminal as a workspace shortcut: the tab holding focus takes it
  useEffect(() => {
    const on = (event: Event) => {
      const id = (event as CustomEvent<{ id: string }>).detail?.id;
      if (SPLIT_ACTIONS.has(id) && box.current?.contains(document.activeElement)) actRef.current(id);
    };
    window.addEventListener('workspace-shortcut', on);
    return () => window.removeEventListener('workspace-shortcut', on);
  }, []);

  const { panes, dividers } = paneRects(layout);
  const ids = panesOf(layout);
  const split = !isLeaf(layout);
  const focus = (pane: string) => {
    if (pane !== now.current.focused) onLayout(now.current.layout, pane);
  };
  const paneExited = (pane: string, code: number, kept: boolean) => {
    onPaneExit?.(pane);
    // a command that leaves its lines keeps its pane, beside others too, until it is closed
    if (kept) return noteEnded(pane);
    const rest = closePane(now.current.layout, pane);
    const change = () => {
      // the last pane keeps its exited shell on screen, as a tab of one pane does
      if (!rest) return onExit(code);
      const nextFocus = now.current.focused === pane ? panesOf(rest)[0] : now.current.focused;
      now.current = { layout: rest, focused: nextFocus };
      onLayout(rest, nextFocus);
    };
    // what takes its place takes the keyboard only from it: a shell that ends by itself may end while the person types elsewhere
    if (box.current!.contains(document.activeElement)) change();
    else unasked(change);
  };
  const drag = (d: PaneDivider, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = box.current!;
    const rect = el.getBoundingClientRect();
    stopDrag.current?.();
    // one placement per frame on the panes themselves, the layout's state on release (src/lib/edgeDrag.ts)
    stopDrag.current = startEdgeDrag(e, {
      axis: d.dir === 'row' ? 'column' : 'row',
      size: (ev) =>
        clampRatio(
          d.dir === 'row'
            ? (ev.clientX - rect.left - d.box.x * rect.width) / (d.box.w * rect.width || 1)
            : (ev.clientY - rect.top - d.box.y * rect.height) / (d.box.h * rect.height || 1),
        ),
      apply: (ratio) => placeAll(el, setRatio(now.current.layout, d.path, ratio)),
      ended: () => {
        stopDrag.current = null;
      },
      commit: (ratio) => {
        const next = setRatio(now.current.layout, d.path, ratio);
        now.current = { ...now.current, layout: next };
        onLayout(next, now.current.focused);
      },
    });
  };

  return (
    <div className="term-split" data-surface={moves?.surface} data-tab={tab.id} ref={box} style={{ display: visible ? 'block' : 'none' }}>
      {ids.map((pane) => {
        const b = panes[pane];
        return (
          <div
            key={pane}
            className="term-pane"
            data-pane={pane}
            data-focused={split && pane === focused ? 'true' : undefined}
            style={paneStyle(b)}
            onPointerDownCapture={() => focus(pane)}
            onFocusCapture={() => focus(pane)}
          >
            {moves && (
              <button
                type="button"
                className="term-grip"
                aria-label="Move terminal pane"
                tabIndex={-1}
                onPointerDown={(e) => {
                  // the shell in focus keeps it
                  e.preventDefault();
                  stopMove.current = startPaneDrag(e, moves, tab.id, pane);
                }}
              />
            )}
            <TermView
              tab={paneTab(tab, pane)}
              visible={visible}
              focused={pane === focused}
              asked={asked}
              restored={restored?.[pane]}
              onExit={(code, kept) => paneExited(pane, code, kept)}
              onTerminal={onTerminal && ((term) => onTerminal(pane, term))}
              onShortcut={(id) => actRef.current(id)}
              takesShortcut={(id) => split || !/^(next|prev|move)-terminal-pane/.test(id)}
            />
          </div>
        );
      })}
      {dividers.map((d) => (
        <div
          key={d.path || 'root'}
          data-path={d.path}
          className="term-divider"
          data-dir={d.dir}
          role="separator"
          aria-orientation={d.dir === 'row' ? 'vertical' : 'horizontal'}
          aria-label="Resize terminal panes"
          style={dividerStyle(d)}
          onPointerDown={(e) => drag(d, e)}
        />
      ))}
    </div>
  );
}
