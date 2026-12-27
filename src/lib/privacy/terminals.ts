// Which rows of a terminal on screen continue the one above, for reading a wrapped value as one.
import type { Terminal } from '@xterm/xterm';

const terminals = new WeakMap<Element, Terminal>();

/** Called once a terminal is opened in `host`. */
export function registerTerminal(host: Element, term: Terminal): void {
  terminals.set(host, term);
}

/** Whether row `i` of the screen continues the row above; never for a terminal nobody registered. */
export function terminalRows(rows: Element): (i: number) => boolean {
  const term = terminals.get(rows.closest('.xterm')?.parentElement as Element);
  return (i) => {
    const buffer = term?.buffer.active;
    return !!buffer?.getLine(buffer.viewportY + i)?.isWrapped;
  };
}
