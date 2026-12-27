// The terminal pane: terminal tabs over the working directory, each an xterm view of a shell.

import { defaultShellName } from '../../lib/platform';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useEffectOn } from '../../lib/effects';
import { visiblePoll } from '../../lib/visiblePoll';
import { onActivate } from '../../lib/focus';
import { set as setState } from '../../store/core';
import { Plus, X, SquareTerminal } from '../ui/icons';
import { basename } from '../../lib/paths';
import { machineShellTab, shellWhere, sshTargetOf, type ShellMachine } from '../../lib/machineShell';
import { clampSplit } from '../../lib/splitClamp';
import { startEdgeDrag } from '../../lib/edgeDrag';
import type { Tab, TermEvents, TermIo, TermTransport } from '../../session/terminalTransport';
import type { SavedTerminals } from '../../lib/native/terminals';
import { closeTerminals, hideTerminalPanel, tellPanelShells } from '../../lib/terminalClose';
import { leaf, panesOf } from '../../lib/terminalLayout';
import { TerminalSplit } from './TerminalSplit';
import { TermView } from './TermView';
import { movedTabs } from '../../lib/terminalHandover';
import type { PaneMoves } from './paneDrag';
import { paneLines, restoredTabs, saveTerminals, savedTerminals, takeSaved, untaken, type PanelTab } from './terminalRestore';

export type { Tab, TermEvents, TermIo, TermTransport };
export { TermView };
export { fitTerminal, termFontFamily } from './TermView';

/** A new shell tab in `cwd`, titled after the folder; for a chat on a machine added over ssh, a shell in its folder there (this Mac has no folder of it). */
function shellTab(cwd: string, machine?: ShellMachine | null): Tab {
  return (
    (machine && machineShellTab(machine, cwd)) || { id: `term-${crypto.randomUUID()}`, cwd, title: basename(cwd) || defaultShellName() }
  );
}

/** The bottom terminal keeps 120px and leaves the chat above it 200px, through the shared split clamp. */
const TERMINAL_SPLIT = { min: 120, keep: 200 };
/** How often the panel's tabs and their newest lines are kept for a restore. */
const KEEP_EVERY_MS = 5000;

/** `hidden`: the window is the docked panel, which shows the chat alone; the shells go on. */
export function TerminalPanel({ cwd, machine = null, hidden = false }: { cwd: string; machine?: ShellMachine | null; hidden?: boolean }) {
  // the panel opens with the tabs it had before a reload or the last quit (fresh shells under their old lines), else one shell
  // a chat on a machine this Mac has no ssh to has no shell: none is started here in its place
  const noShell = !!machine && !sshTargetOf(machine.id);
  // null while the kept tabs are read
  const [tabs, setTabs] = useState<PanelTab[] | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [height, setHeight] = useState(260);
  // the height last chosen: a shorter window takes room from the panel, and a taller one gives it back
  const wanted = useRef(height);
  const panel = useRef<HTMLDivElement>(null);
  const stopDrag = useRef<(() => void) | null>(null);
  const lines = useRef(paneLines());
  // one read per panel, which Strict Mode's second effect run shares: the record is handed out once
  const taking = useRef<Promise<SavedTerminals | null> | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);
  const opening = useEffectEvent((saved: SavedTerminals | null) => {
    const back = restoredTabs(saved);
    const first = back.tabs.length ? back.tabs : noShell ? [] : [shellTab(cwd, machine)];
    setTabs(first);
    setActive(back.active ?? first[0]?.id ?? null);
  });
  useEffect(() => {
    let alive = true;
    taking.current ??= takeSaved();
    // a panel gone before the read ends gives the record back, so the next one opens with it
    void taking.current.then((saved) => (alive ? opening(saved) : saved && saveTerminals(untaken(saved))));
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => tellPanelShells(() => (tabs ?? []).flatMap((t) => panesOf(t.layout ?? leaf(t.id)))), [tabs]);
  // kept as they change, every few seconds for new output, when the page goes and when the panel is hidden
  // (only a record that changed: an idle panel sends nothing, and main writes nothing)
  const sent = useRef('');
  // its last tab closed: the panel goes before that empty list is committed, and its unmount must not send the old one
  const ended = useRef(false);
  const keep = useEffectEvent(() => {
    if (!tabs || ended.current) return;
    const record = savedTerminals(tabs, active, lines.current.lines);
    const text = JSON.stringify(record);
    if (text === sent.current) return;
    sent.current = text;
    saveTerminals(record);
  });
  useEffectOn([tabs, active], () => {
    keep();
  });
  useEffect(() => {
    // the shared poll parks while the window is hidden: what it had is kept as it hides
    const stop = visiblePoll('terminal-restore', KEEP_EVERY_MS, keep, { wake: false });
    const gone = () => keep();
    const hidden = () => document.visibilityState === 'hidden' && keep();
    window.addEventListener('pagehide', gone);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      stop();
      window.removeEventListener('pagehide', gone);
      document.removeEventListener('visibilitychange', hidden);
      keep();
    };
  }, []);
  // a window made shorter after the panel opened must not leave the chat above it without room
  useEffect(() => {
    const lane = panel.current!.parentElement!;
    // a drag owns the height until it is released, and fits the column with each frame
    const ro = new ResizeObserver(() => stopDrag.current || setHeight(clampSplit(wanted.current, lane.clientHeight, TERMINAL_SPLIT)));
    ro.observe(lane);
    return () => ro.disconnect();
  }, []);

  // a chat on another machine or folder than the shells open: its own shell comes up beside them, so "Open terminal" is never one on this Mac
  const where = machine && machineShellTab(machine, cwd) ? shellWhere(machine) : null;
  useEffectOn([where, noShell, !tabs], () => {
    // (a chat on this Mac after one on a machine without ssh finds no tab: it gets one)
    if (!tabs || noShell || (where ? tabs.some((x) => x.where === where) : tabs.length > 0)) return;
    const tab = shellTab(cwd, machine);
    setTabs((t) => [...t!, tab]);
    setActive(tab.id);
  });

  const newTab = () => {
    ended.current = false;
    const tab = shellTab(cwd, machine);
    setTabs((t) => [...t!, tab]);
    setActive(tab.id);
  };

  // Unmounting the tab's panes kills their ptys.
  const close = (id: string) => {
    setTabs((t) => {
      const rest = t!.filter((x) => x.id !== id);
      // the panel unmounts with its last tab, before this list is committed: nothing is kept for it to bring back
      if (!rest.length) {
        ended.current = true;
        saveTerminals({ active: null, tabs: [] });
        setState({ bottomPanelOpen: false });
      }
      if (active === id) setActive(rest[rest.length - 1]?.id ?? null);
      return rest;
    });
  };
  // a pane's drag reads the tabs as they are when it moves, not as they were at the press
  const latest = useRef({ tabs, active });
  latest.current = { tabs, active };
  const moves: PaneMoves = {
    surface: 'bottom',
    front: () => latest.current.active!,
    open: (id) => {
      if (latest.current.tabs!.some((t) => t.id === id)) setActive(id);
    },
    machineOf: (id) => latest.current.tabs!.find((t) => t.id === id)!.where?.split('\n')[0] ?? '',
    layoutOf: (id) => {
      // asked only about drawn tabs: a tab that goes takes its drag with it
      const tab = latest.current.tabs!.find((t) => t.id === id)!;
      return tab.layout ?? { pane: tab.id };
    },
    move: (from, pane, drop) => {
      // a drag starts on a drawn pane: the tabs are read
      const next = movedTabs<PanelTab>(latest.current.tabs!, from, pane, drop, {
        layout: (t) => t.layout,
        focused: (t) => t.focused,
        set: (t, layout, focused) => ({ ...t, layout, focused }),
        fresh: (t) => ({ id: `term-${crypto.randomUUID()}`, cwd: t.cwd, title: t.title, command: t.command, where: t.where }),
      });
      if (!next) return;
      setTabs(next.tabs);
      setActive(next.front);
    },
  };
  const update = (id: string, patch: Partial<PanelTab>) => setTabs((x) => x!.map((y) => (y.id === id ? { ...y, ...patch } : y)));
  const shown = tabs ?? [];

  return (
    <div className="bottom-panel" ref={panel} hidden={hidden} style={{ height }}>
      <div
        className="bottom-resize"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const startY = e.clientY;
          const startH = height;
          // the column it shares with the chat above it, not the window (the title bar is part of the window too)
          const el = panel.current!;
          const lane = el.parentElement!;
          stopDrag.current?.();
          // one height per frame on the panel itself, its state on release (src/lib/edgeDrag.ts, #2049)
          stopDrag.current = startEdgeDrag(e, {
            axis: 'row',
            size: (ev) => clampSplit(startH + startY - ev.clientY, lane.clientHeight || window.innerHeight, TERMINAL_SPLIT),
            apply: (h) => {
              el.style.height = `${h}px`;
            },
            ended: () => {
              stopDrag.current = null;
            },
            commit: (h) => {
              wanted.current = h;
              setHeight(h);
            },
          });
        }}
      />
      <div className="bottom-tabs" data-term-strip="bottom">
        {shown.map((t) => (
          // a tab, not a <button>: it holds its close button
          <div
            key={t.id}
            className={`bottom-tab ${t.id === active ? 'active' : ''}`}
            data-term-tab={t.id}
            role="button"
            tabIndex={0}
            aria-pressed={t.id === active}
            aria-label={t.exited == null ? t.title : `${t.title} (exited)`}
            onClick={() => setActive(t.id)}
            onKeyDown={onActivate(() => setActive(t.id))}
          >
            <SquareTerminal size={13} />
            <span>{t.title}</span>
            {t.exited != null && <span className="bottom-tab-exit">exited</span>}
            <button
              className="icon-btn xs"
              aria-label={`Close ${t.title}`}
              onClick={(e) => {
                e.stopPropagation();
                void closeTerminals(panesOf(t.layout ?? leaf(t.id)), () => close(t.id));
              }}
            >
              <X size={12} />
            </button>
          </div>
        ))}
        {!noShell && tabs && (
          <button className="icon-btn xs" onClick={newTab} title="New terminal">
            <Plus size={14} />
          </button>
        )}
        <div className="bottom-tabs-spacer" />
        <button
          className="icon-btn xs"
          onClick={() => void hideTerminalPanel(() => setState({ bottomPanelOpen: false }))}
          title="Hide panel"
        >
          <X size={14} />
        </button>
      </div>
      <div className="bottom-body">
        {noShell && <div className="bottom-note">{machine!.name} has no ssh from this Mac, so there is no terminal here.</div>}
        {shown.map((t) => (
          <TerminalSplit
            key={t.id}
            tab={t}
            layout={t.layout}
            focused={t.focused}
            visible={t.id === active}
            restored={t.restored}
            moves={moves}
            onLayout={(layout, focused) => update(t.id, { layout, focused })}
            onExit={(code) => update(t.id, { exited: code })}
            onClose={() => void closeTerminals(panesOf(t.layout ?? leaf(t.id)), () => close(t.id))}
            onTerminal={lines.current.set}
          />
        ))}
      </div>
    </div>
  );
}
