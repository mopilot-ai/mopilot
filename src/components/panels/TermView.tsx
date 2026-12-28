// One terminal view: an xterm over one shell, with its find bar and keys. Its terminal and shell outlive a move to another tab.

import { registerTerminal } from '../../lib/privacy/terminals';
import { isWin, platform } from '../../lib/platform';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useEffectOn } from '../../lib/effects';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { native } from '../../lib/native';
import { terminalShortcut } from '../../lib/terminalShortcuts';
import { useTerminalFind, type HeldFind } from './useTerminalFind';
import { TerminalFindBar } from './TerminalFindBar';
import { findActionFor } from './browserPanel/FindBar';
import { useStore, get as getState } from '../../store/core';
import { useResolvedDark } from '../markdown/Markdown';
import { noteIgnored, errorText } from '../../lib/ignored';
import { adopt, isMoving, park } from '../../lib/terminalHandover';
import { defaultPalette } from '../../../shared/defaultPalette.mjs';
import type { Tab, TermTransport } from '../../session/terminalTransport';
import { PeekCard } from '../markdown/LinkPeek';
import { peekLinkProvider, type PeekAt } from './terminalPeekLinks';

/** Fit a terminal to its panel. A panel with no size yet (hidden, or not laid out) throws; it is fitted again when it gets one. */
export function fitTerminal(fit: Pick<FitAddon, 'fit'> | null) {
  try {
    fit?.fit();
  } catch (e) {
    noteIgnored('fit a terminal to a panel with no size', e);
  }
}

/** The actions every terminal view takes itself; the rest are its split tab's. */
const OWN_ACTIONS = new Set(['clear-terminal', 'terminal-find']);

/** What the view showing a terminal answers it with: replaced when the pane moves to another tab. */
type Shown = {
  exit(code: number, kept: boolean): void;
  failed(message: string): void;
  accepts(): boolean;
  peek(at: PeekAt): void;
  key(event: KeyboardEvent): boolean;
};
/** A terminal and its shell, apart from the view that shows them. */
type Session = { term: Terminal; fit: FitAddon; shown: Shown; end(): void };

/** The default: this window's own pty, started for the view and ended with it. */
const ptyTransport: TermTransport = (tab, size, on) => {
  let alive = true;
  let inputTimer: ReturnType<typeof setTimeout> | undefined;
  const off = native.pty.onEvent((e) => {
    if (e.id !== tab.id) return;
    if (e.type === 'data') on.data(e.data);
    else on.exit(e.exitCode);
  });
  native.pty
    .spawn(tab.id, {
      command: tab.command,
      // a tab on a machine: its ssh is the person's shell there
      ...(tab.where && { interactive: true }),
      windowsCommandLine: tab.windowsCommandLine,
      env: tab.env,
      cwd: tab.cwd,
      cols: size.cols,
      rows: size.rows,
      systemBrowser: tab.signIn,
    })
    .then(() => {
      if (!alive) return;
      if (tab.input) inputTimer = setTimeout(() => native.pty.write(tab.id, tab.input!), 400);
    })
    .catch((e) => {
      if (alive) on.error(errorText(e));
    });
  return {
    write: (d) => native.pty.write(tab.id, d),
    resize: (cols, rows) => native.pty.resize(tab.id, cols, rows),
    close: () => {
      alive = false;
      clearTimeout(inputTimer);
      off();
      // the pty may already have exited
      native.pty.kill(tab.id).catch((e) => noteIgnored("end a closed terminal's shell", e));
    },
  };
};

export function TermView({
  tab,
  visible,
  onExit,
  onError,
  transport,
  readOnly = false,
  focused = true,
  asked,
  restored,
  onTerminal,
  onShortcut,
  takesShortcut = () => true,
}: {
  tab: Tab;
  visible: boolean;
  /** the process ended; `kept`: its command leaves its lines on screen (Tab.keep), wherever the pane was moved since */
  onExit: (code: number, kept: boolean) => void;
  onError?: (message: string) => void;
  /** a process someone else owns (a harness install run in main); by default the view starts its own pty */
  transport?: TermTransport;
  /** A shared package log accepts no terminal input. */
  readOnly?: boolean;
  /** a split tab's pane takes focus when shown only if it is the tab's focused one */
  focused?: boolean;
  /** whether the person asked for it, as it comes on screen: one they didn't leaves the keyboard where it is (none: always) */
  asked?: () => boolean;
  /** text shown before the shell starts: an earlier shell's lines and the line saying so (TerminalSplit.tsx restoredText) */
  restored?: string;
  /** the terminal once it is open, and null once it is gone: its owner reads its lines to keep them (restore) */
  onTerminal?: (term: Terminal | null) => void;
  /** a terminal action other than Clear (split, close or focus a pane), for the split tab that holds this view */
  onShortcut?: (id: string) => void;
  /** which of those actions it takes now (focus steps only in a split tab); the others stay the program's keys */
  takesShortcut?: (id: string) => boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wasReadOnly = useRef(false);
  const [peek, setPeek] = useState<PeekAt>(null);
  const dark = useResolvedDark();
  const fontSize = useStore((s) => s.prefs.codeFontSize);
  // the latest handler: callers pass a new one each render
  const exited = useEffectEvent(onExit);
  const failed = useEffectEvent((message: string) => onError?.(message));
  const acceptsInput = useEffectEvent(() => !readOnly);
  const find = useTerminalFind();
  const clearScreen = useEffectEvent(() => {
    termRef.current?.clear();
    find.cleared();
  });
  const shortcut = useEffectEvent((id: string) =>
    id === 'clear-terminal' ? clearScreen() : id === 'terminal-find' ? find.command('open') : onShortcut?.(id),
  );
  const handles = useEffectEvent((id: string) => OWN_ACTIONS.has(id) || (!!onShortcut && takesShortcut(id)));
  // the app's find-next and find-previous keys step the open bar from the terminal too; closed, they are the program's
  const findStep = useEffectEvent((event: KeyboardEvent) => {
    const action = find.open && event.type === 'keydown' ? findActionFor(event, getState().prefs.keybindings) : null;
    if (!action || action === 'open') return false;
    event.preventDefault();
    find.command(action);
    return true;
  });
  const found = useEffectEvent((term: Terminal | null) => find.attach(term));
  const takeFind = useEffectEvent((held: HeldFind) => find.take(held));
  const keepFind = useEffectEvent(() => find.keep());
  const opened = useEffectEvent((term: Terminal | null) => onTerminal?.(term));

  // One shell per session id: a new id ends this one and starts another. The rest of `tab` (command, folder, input)
  // is how the session starts, and callers rebuild it each render, so it is no reason to start again; a new terminal
  // starts in the current theme and font size, and the effects below follow later changes. A pane moved here from another
  // tab keeps its terminal, shell and find bar.
  useEffectOn([tab.id], () => {
    let alive = true;
    const shown: Shown = {
      exit: (code, kept) => exited(code, kept),
      failed: (message) => failed(message),
      accepts: () => acceptsInput(),
      peek: setPeek,
      key: (event) =>
        alive ? !findStep(event) && terminalShortcut(event, getState().prefs.keybindings, shortcut, platform, handles) : true,
    };
    const held = adopt<{ session: Session; find: HeldFind }>(tab.id);
    const session = held?.session ?? start(shown);
    const { term, fit } = session;
    session.shown = shown;
    if (held) ref.current!.appendChild(term.element!);
    termRef.current = term;
    fitRef.current = fit;
    // no size yet: the ResizeObserver fits it later
    fitTerminal(fit);
    opened(term);
    if (held) takeFind(held.find);
    else found(term);
    const clear = (event: Event) => {
      const { id } = (event as CustomEvent<{ id: string }>).detail;
      if (OWN_ACTIONS.has(id) && ref.current?.contains(document.activeElement)) shortcut(id);
    };
    window.addEventListener('workspace-shortcut', clear);
    // a hidden panel has no size; it fits again when shown
    const ro = new ResizeObserver(() => fitTerminal(fit));
    ro.observe(ref.current!);
    return () => {
      alive = false;
      window.removeEventListener('workspace-shortcut', clear);
      setPeek(null);
      ro.disconnect();
      opened(null);
      if (isMoving(tab.id)) return park(tab.id, { session, find: keepFind() });
      found(null);
      session.end();
    };
  });
  /** A new terminal in this view, and its shell. */
  const start = useEffectEvent((shown: Shown): Session => {
    const term = new Terminal({
      // Official terminal: 12px system monospace.
      fontFamily: termFontFamily(),
      fontSize,
      cursorBlink: !readOnly,
      disableStdin: readOnly,
      allowProposedApi: true,
      theme: termTheme(dark),
      scrollback: 5000,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    // `end` is set once the shell has started
    const session = { term, fit, shown } as Session;
    const links = term.registerLinkProvider(peekLinkProvider(term, (at) => session.shown.peek(at)));
    term.open(ref.current!);
    registerTerminal(ref.current!, term);
    // fitted before the shell starts, so that it is told its real size
    fitTerminal(fit);
    // an earlier shell's lines go above this one's, never to it
    if (restored) term.write(restored);
    const io = (transport ?? ptyTransport)(
      tab,
      { cols: term.cols, rows: term.rows },
      {
        data: (d) => term.write(d),
        exit: (code) => {
          term.write(`\r\n\x1b[2m[process exited with code ${code}]\x1b[0m\r\n`);
          session.shown.exit(code, tab.keep === 'any' || (tab.keep === 'failed' && code !== 0));
        },
        error: (message) => {
          term.write(`\r\n\x1b[31m${message}\x1b[0m\r\n`);
          session.shown.failed(message);
        },
      },
    );
    term.attachCustomKeyEventHandler((event) => session.shown.key(event));
    const dataSub = term.onData((d) => {
      if (session.shown.accepts()) io.write(d);
    });
    const resizeSub = term.onResize(({ rows, cols }) => io.resize(cols, rows));
    session.end = () => {
      io.close();
      dataSub.dispose();
      resizeSub.dispose();
      links.dispose();
      term.dispose();
    };
    return session;
  });

  useEffect(() => {
    const term = termRef.current!;
    term.options.disableStdin = readOnly;
    term.options.cursorBlink = !readOnly;
    term.options.cursorInactiveStyle = readOnly ? 'none' : 'outline';
    // a terminal that takes no input looks ended: no cursor; one that takes input again shows it (a program hides its own)
    if (readOnly) term.write('\x1b[?25l');
    else if (wasReadOnly.current) term.write('\x1b[?25h');
    wasReadOnly.current = readOnly;
  }, [readOnly]);
  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = termTheme(dark);
  }, [dark]);
  // a new code font size applies to open terminals too, refitted to the panel
  useEffect(() => {
    // the session's terminal: its effect above runs first
    const term = termRef.current!;
    if (term.options.fontSize === fontSize) return;
    term.options.fontSize = fontSize;
    fitTerminal(fitRef.current);
  }, [fontSize]);
  // fit and focus the terminal when shown, and its replacement when the session changes while shown; in a split tab, the
  // focused pane only (the others are fitted by their ResizeObserver). One the person didn't ask for leaves the keyboard
  // where it is: the rest of a message being written would go into the shell, and its Enter would run it.
  useEffectOn([visible, tab.id, focused], () => {
    if (visible && focused) {
      // now, not in the frame: by then the pane may have changed again
      const takes = asked?.() ?? true;
      const frame = requestAnimationFrame(() => {
        try {
          fitRef.current?.fit();
        } catch (e) {
          // still zero-sized: the ResizeObserver fits it later
          noteIgnored('fit a terminal to a panel with no size', e);
        }
        if (takes) termRef.current?.focus();
      });
      return () => cancelAnimationFrame(frame);
    }
  });

  return (
    <>
      <TerminalFindBar find={find} hidden={!visible} />
      <div
        className="term-view"
        ref={ref}
        role={readOnly ? 'log' : undefined}
        aria-label={readOnly ? 'Command output' : undefined}
        style={{ display: visible ? 'block' : 'none' }}
      />
      {peek && <PeekCard url={peek.url} anchor={{ x: peek.x, y: peek.y }} onClose={() => setPeek(null)} />}
    </>
  );
}

/** Official terminal: 12px system monospace. */
export function termFontFamily(win = isWin) {
  return win ? 'Consolas, "Cascadia Mono", monospace' : 'Menlo, monospace';
}

function termTheme(dark: boolean) {
  const { bg, fg, selection } = defaultPalette(dark);
  return { background: bg, foreground: fg, cursor: fg, selectionBackground: selection };
}
