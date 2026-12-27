// Where a page's sheets are drawn: over the whole page, whoever opens them. A sheet fills its parent, so one opened from a line of the transcript or from the dock covered that line only.
import { createContext, Fragment, type ReactNode, useContext, useId, useLayoutEffect, useState, useSyncExternalStore } from 'react';

type Sheets = {
  put: (id: string, sheet: ReactNode) => void;
  drop: (id: string) => void;
  subscribe: (listener: () => void) => () => void;
  shown: () => ReadonlyMap<string, ReactNode>;
};

const PageSheets = createContext<Sheets | null>(null);

function createSheets(): Sheets {
  let shown: ReadonlyMap<string, ReactNode> = new Map();
  const listeners = new Set<() => void>();
  const change = (edit: (next: Map<string, ReactNode>) => void) => {
    const next = new Map(shown);
    edit(next);
    shown = next;
    listeners.forEach((listener) => listener());
  };
  return {
    put: (id, sheet) => change((next) => next.set(id, sheet)),
    drop: (id) => change((next) => next.delete(id)),
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    shown: () => shown,
  };
}

/** Around a page's content, inside the view the sheets should cover. They stand beside that content, so VoiceOver reads only the open one. */
export function SheetHost({ children }: { children: ReactNode }) {
  const [sheets] = useState(createSheets);
  return (
    <PageSheets.Provider value={sheets}>
      {children}
      <Shown sheets={sheets} />
    </PageSheets.Provider>
  );
}

// its own component, so that a sheet that opens draws no part of the page again
function Shown({ sheets }: { sheets: Sheets }) {
  const shown = useSyncExternalStore(sheets.subscribe, sheets.shown, sheets.shown);
  return [...shown].map(([id, sheet]) => <Fragment key={id}>{sheet}</Fragment>);
}

/** Draws `sheet` over the page it is opened on; where no page holds sheets it stays in place. What it needs from a context set below the page it must bring along. */
export function useOnPage(sheet: ReactNode): ReactNode {
  const sheets = useContext(PageSheets);
  const id = useId();
  // in the same frame as the tap that opened it
  useLayoutEffect(() => sheets?.put(id, sheet));
  useLayoutEffect(() => () => sheets?.drop(id), [sheets, id]);
  return sheets ? null : sheet;
}
