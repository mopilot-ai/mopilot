// The terminal's links to GitHub pull requests and issues: command-click opens one, and resting the pointer on one asks for its hover card (src/components/markdown/LinkPeek.tsx).
import type { ILink, ILinkProvider, Terminal } from '@xterm/xterm';
import { peekLinksIn } from '../../../shared/linkPeek.mjs';
import { openLink } from '../../session/open';
import { REST_MS } from '../markdown/LinkPeek';

export type PeekAt = { url: string; x: number; y: number } | null;

/** How far a wrapped line is followed each way from the asked row: a link is far shorter, and printed output is not. */
const WRAP_ROWS = 32;

/**
 * The logical line row `y` (1-based) belongs to, its wrapped rows joined, and the cell of each offset in it.
 * A row that wraps on keeps its padding, so a space at its end still ends a link.
 */
function logicalLine(term: Terminal, y: number) {
  const buffer = term.buffer.active;
  const wrapped = (row: number) => buffer.getLine(row - 1)?.isWrapped === true;
  let first = y;
  while (first > 1 && y - first < WRAP_ROWS && wrapped(first)) first--;
  let text = '';
  const starts: number[] = [];
  for (let row = first; ; row++) {
    const more = row - y < WRAP_ROWS && wrapped(row + 1);
    starts.push(text.length);
    text += buffer.getLine(row - 1)?.translateToString(!more) ?? '';
    if (!more) break;
  }
  const cell = (offset: number) => {
    const i = starts.findLastIndex((start) => start <= offset);
    return { x: offset - starts[i] + 1, y: first + i };
  };
  return { text, cell };
}

/** A link provider for `term`; `show` is called with the link under a resting pointer, and with null when it leaves. */
export function peekLinkProvider(term: Terminal, show: (at: PeekAt) => void): ILinkProvider {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    provideLinks(y, callback) {
      const line = logicalLine(term, y);
      const found = peekLinksIn(line.text)
        .map((m) => ({ text: m.text, range: { start: line.cell(m.start), end: line.cell(m.end - 1) } }))
        .filter((m) => m.range.start.y <= y && m.range.end.y >= y);
      const links = found.map(
        (m): ILink => ({
          text: m.text,
          range: m.range,
          decorations: { pointerCursor: true, underline: true },
          activate: (event, text) => {
            if (event.metaKey || event.ctrlKey) openLink(text);
          },
          hover: (event, text) => {
            clearTimeout(timer);
            const { clientX: x, clientY: yy } = event;
            timer = setTimeout(() => show({ url: text, x, y: yy }), REST_MS);
          },
          leave: () => {
            clearTimeout(timer);
            show(null);
          },
        }),
      );
      callback(links.length ? links : undefined);
    },
  };
}
