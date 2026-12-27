// A terminal view's find bar state: one search per terminal (src/lib/terminalSearch.ts), shaped like the browser pane's find.

import { useRef, useState } from 'react';
import type { Terminal } from '@xterm/xterm';
import { createTerminalFind, type TermCount } from '../../lib/terminalSearch';
import type { FindAction, PageFind } from './browserPanel/FindBar';
import { comboFromEvent } from '../../lib/format';
import { platform } from '../../lib/platform';
import { resolveShortcut } from '../../../shared/shortcuts.mjs';

/** A view's search as it stands, for the view its pane moves to. */
export type HeldFind = { session: Session; open: boolean; query: string; matchCase: boolean };
type Session = {
  term: Terminal;
  find: ReturnType<typeof createTerminalFind>;
  out: { count: TermCount | null; show(c: TermCount | null): void };
};

export interface TerminalFind extends PageFind {
  keep(): HeldFind;
  take(held: HeldFind): void;
  matchCase: boolean;
  toggleCase(): void;
  /** the view's terminal, once open; null as it goes */
  attach(term: Terminal | null): void;
  /** after Clear */
  cleared(): void;
}

export function useTerminalFind(): TerminalFind {
  const [open, setOpen] = useState(false);
  const [focusKey, setFocusKey] = useState(0);
  const [query, setQuery] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [count, setCount] = useState<TermCount | null>(null);
  const session = useRef<Session | null>(null);
  const isOpen = useRef(false);
  const close = () => {
    isOpen.current = false;
    setOpen(false);
    setCount(null);
    session.current?.find.close();
    session.current?.term.focus();
  };
  const step = (forward: boolean) => session.current?.find.step(forward);
  return {
    open,
    focusKey,
    query,
    matchCase,
    count,
    close,
    step,
    // off macOS the terminal's ⌃⇧F is not the pane's ⌃F: pressed in the bar it selects the term again, as from the shell
    ownAction(e, bindings) {
      const combo = comboFromEvent(e);
      return combo && resolveShortcut(combo, bindings, 'terminal', platform)?.id === 'terminal-find' ? 'open' : null;
    },
    command(action: FindAction) {
      if (action !== 'open' && isOpen.current) return step(action === 'next');
      isOpen.current = true;
      setOpen(true);
      setFocusKey((k) => k + 1);
      session.current?.find.open();
    },
    search(text) {
      setQuery(text);
      session.current?.find.search(text);
    },
    toggleCase() {
      // the bar's button: it shows only over an open terminal
      const { find } = session.current!;
      const on = !find.matchCase;
      setMatchCase(on);
      find.setMatchCase(on);
    },
    // read as the view goes, while its terminal is still attached
    keep: () => ({ session: session.current!, open: isOpen.current, query, matchCase }),
    take(held) {
      session.current = held.session;
      isOpen.current = held.open;
      setOpen(held.open);
      setQuery(held.query);
      setMatchCase(held.matchCase);
      held.session.out.show = setCount;
      setCount(held.session.out.count);
    },
    attach(term) {
      session.current?.find.dispose();
      const out: Session['out'] = { count: null, show: setCount };
      const counted = (c: TermCount | null) => {
        out.count = c;
        out.show(c);
      };
      session.current = term && { term, find: createTerminalFind(term, counted), out };
      isOpen.current = false;
      setOpen(false);
      setCount(null);
      setMatchCase(false);
    },
    cleared: () => session.current?.find.cleared(),
  };
}
