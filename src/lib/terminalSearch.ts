// Find in a terminal's scrollback over xterm's buffer: the matches (wrapped rows joined, wide letters counted in cells) and
// the one marked, kept in place while output arrives.

import { DEFAULT_PALETTE } from '../../shared/defaultPalette.mjs';

/** What the search reads of xterm's buffer. */
export interface SearchCell {
  getChars(): string;
  getWidth(): number;
}
export interface SearchLine {
  isWrapped: boolean;
  length: number;
  /** `into`: a cell to fill, so a long search makes no object for each. */
  getCell(x: number, into?: SearchCell): SearchCell | undefined;
  translateToString(trimRight?: boolean): string;
}
export interface SearchBuffer {
  length: number;
  baseY: number;
  cursorY: number;
  viewportY: number;
  getLine(y: number): SearchLine | undefined;
  getNullCell?(): SearchCell;
}
/** A match: where it starts, and how many cells it covers (over the row's end into the next when it wraps). */
export interface TermMatch {
  row: number;
  col: number;
  cells: number;
}

/** The most matches counted; the newest are kept. */
export const MATCH_CAP = 5000;

const fold = (text: string, matchCase: boolean) => (matchCase ? text : text.toLowerCase());
const unspaced = (text: string) => text.replace(/ /g, '');
/** A line of these alone has one letter in each cell: its text's places are its cells', so no cell is read. */
const PLAIN = /^[ -~]*$/;

/** The matches in a plain line's text. */
function plainMatches(text: string, width: number, first: number, needle: string): TermMatch[] {
  const found: TermMatch[] = [];
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length))
    found.push({ row: first + Math.floor(at / width), col: at % width, cells: needle.length });
  return found;
}

/** The matches of `query` in one line of text, which `rows` (from `first`) show wrapped. */
function lineMatches(rows: SearchLine[], first: number, needle: string, matchCase: boolean, into?: SearchCell): TermMatch[] {
  let text = '';
  // for each code unit of `text`: the cell it starts in and the cell after it, counted from the line's first
  const starts: number[] = [];
  const ends: number[] = [];
  const width = rows[0].length;
  rows.forEach((line, r) => {
    for (let x = 0; x < line.length; x++) {
      const cell = line.getCell(x, into)!;
      const w = cell.getWidth();
      // the second half of a wide letter
      if (!w) continue;
      const chars = cell.getChars();
      // the cell a wide letter left empty when it did not fit at the row's end
      if (!chars && x === line.length - 1 && rows[r + 1]?.getCell(0)?.getWidth() === 2) continue;
      const add = fold(chars || ' ', matchCase);
      text += add;
      for (let i = 0; i < add.length; i++) {
        starts.push(r * width + x);
        ends.push(r * width + x + w);
      }
    }
  });
  const found: TermMatch[] = [];
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) {
    const from = starts[at];
    found.push({ row: first + Math.floor(from / width), col: from % width, cells: ends[at + needle.length - 1] - from });
  }
  return found;
}

/** Every match in the buffer, oldest first; `more` when older ones were left out at the cap. */
export function searchBuffer(
  buffer: Pick<SearchBuffer, 'length' | 'getLine' | 'getNullCell'>,
  query: string,
  matchCase: boolean,
  cap = MATCH_CAP,
) {
  const needle = fold(query, matchCase);
  const matches: TermMatch[] = [];
  let more = false;
  if (!needle) return { matches, more };
  const quick = unspaced(needle);
  const into = buffer.getNullCell?.();
  let rows: SearchLine[] = [];
  let text = '';
  for (let y = buffer.length - 1; y >= 0 && !more; y--) {
    const line = buffer.getLine(y);
    if (!line) continue;
    rows.unshift(line);
    text = line.translateToString(false) + text;
    if (line.isWrapped && y > 0) continue;
    // most lines have no match: the cells are only walked in one that can
    const folded = fold(text, matchCase);
    const plain = PLAIN.test(text) && text.length === rows.length * rows[0].length;
    if (plain ? folded.includes(needle) : unspaced(folded).includes(quick)) {
      const found = plain ? plainMatches(folded, rows[0].length, y, needle) : lineMatches(rows, y, needle, matchCase, into);
      for (let i = found.length - 1; i >= 0; i--) {
        if (matches.length === cap) {
          more = true;
          break;
        }
        matches.push(found[i]);
      }
    }
    rows = [];
    text = '';
  }
  return { matches: matches.reverse(), more };
}

type Marker = import('@xterm/xterm').IMarker;
interface Disposable {
  dispose(): void;
}
/**
 * The marked match's fill, the brand's in either mode (xterm takes hex only, no CSS variable). The text keeps its own
 * colour: while the match is also selected the selection's pale fill lies over this one, and white on that cannot be read.
 */
const MARK = { backgroundColor: DEFAULT_PALETTE.light.accent };

/** What a find needs of an xterm Terminal. */
export interface SearchTerm {
  rows: number;
  cols: number;
  buffer: { active: SearchBuffer };
  registerMarker(cursorYOffset: number): Marker | undefined;
  registerDecoration(options: { marker: Marker; x: number; width: number; backgroundColor: string }): Disposable | undefined;
  select(column: number, row: number, length: number): void;
  hasSelection(): boolean;
  clearSelection(): void;
  scrollToLine(line: number): void;
  onWriteParsed(listener: () => void): Disposable;
  onResize(listener: () => void): Disposable;
}

export interface TermCount {
  active: number;
  total: number;
  more: boolean;
}

/** How long after output or a resize the matches are read again: once for a burst, so a busy program leaves typing alone. */
export const RESEARCH_MS = 200;

/**
 * One terminal's find. It listens to the terminal only while open; `onCount` gets the current match of how many (null with
 * nothing typed). The view moves only when the person asks (a new term, next, previous) or the pane is resized.
 */
export function createTerminalFind(term: SearchTerm, onCount: (count: TermCount | null) => void) {
  let query = '';
  let matchCase = false;
  let matches: TermMatch[] = [];
  let more = false;
  let index = -1;
  // the marked match's place: a marker follows its line as old lines are dropped (none on a full-screen program's screen)
  let held: { marker?: Marker; row: number; col: number } | null = null;
  // the mark's own drawing: the selection goes with the next key typed, these stay (a full-screen program's screen has
  // no markers, so only the selection there)
  let drawn: Disposable[] = [];
  let subs: Disposable[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let resized = false;

  const tell = () => onCount(query ? { active: index + 1, total: matches.length, more } : null);
  const drop = () => {
    held?.marker?.dispose();
    held = null;
    for (const item of drawn) item.dispose();
    drawn = [];
    index = -1;
  };
  const read = () => {
    ({ matches, more } = searchBuffer(term.buffer.active, query, matchCase));
  };
  /** Colours the match's cells, row by row where it wraps. */
  const draw = (match: TermMatch, first: Marker) => {
    const buf = term.buffer.active;
    let x = match.col;
    for (let row = match.row, left = match.cells; left > 0; row++) {
      // the screen gave the first row a marker, so it gives the next ones theirs
      const marker = row === match.row ? first : term.registerMarker(row - buf.baseY - buf.cursorY)!;
      // the first row's marker is `held`'s, disposed with it
      if (marker !== first) drawn.push(marker);
      const width = Math.min(left, term.cols - x);
      const decoration = term.registerDecoration({ marker, x, width, ...MARK });
      if (decoration) drawn.push(decoration);
      left -= width;
      x = 0;
    }
  };
  /** `quiet`: for output's sake, so the view stays where it is and the person's own selection is left alone. */
  const mark = (at: number, quiet = false) => {
    drop();
    const match = matches[at];
    if (!match) return term.clearSelection();
    index = at;
    const buf = term.buffer.active;
    held = { marker: term.registerMarker(match.row - buf.baseY - buf.cursorY), row: match.row, col: match.col };
    if (held.marker) draw(match, held.marker);
    if (!quiet && (match.row < buf.viewportY || match.row >= buf.viewportY + term.rows))
      term.scrollToLine(Math.max(0, match.row - Math.floor(term.rows / 2)));
    if (!quiet || !term.hasSelection()) term.select(match.col, match.row, match.cells);
  };
  /** The first match from the top of what is in view, else the last. */
  const inView = () => {
    const from = term.buffer.active.viewportY;
    const at = matches.findIndex((m) => m.row >= from);
    return at < 0 ? matches.length - 1 : at;
  };
  /** Matches and none marked (the first to arrive, or the marked one went): one of them is, so the count never reads 0. */
  const adopt = () => {
    if (index < 0 && matches.length) mark(inView(), true);
  };
  /** A new term or case: the first match from the top of what is in view, else the last. */
  const start = () => {
    read();
    mark(inView());
    tell();
  };
  /** The same term after output or a resize. */
  const again = () => {
    timer = undefined;
    const reflowed = resized;
    resized = false;
    const was = index;
    read();
    if (was >= 0 && held) {
      // a reflow moves columns, not the order of the matches
      if (reflowed) mark(Math.min(was, matches.length - 1));
      else {
        const row = held.marker ? held.marker.line : held.row;
        const col = held.col;
        index = matches.findIndex((m) => m.row === row && m.col === col);
        // cleared, reset, rewritten or dropped off the top
        if (index < 0) {
          drop();
          term.clearSelection();
        }
      }
    }
    adopt();
    tell();
  };
  const later = () => {
    timer ??= setTimeout(again, RESEARCH_MS);
  };
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
    resized = false;
    for (const sub of subs) sub.dispose();
    subs = [];
  };

  return {
    get matchCase() {
      return matchCase;
    },
    open() {
      if (subs.length) return;
      subs = [
        term.onWriteParsed(later),
        term.onResize(() => {
          resized = true;
          later();
        }),
      ];
      if (query) start();
    },
    search(text: string) {
      query = text;
      start();
    },
    setMatchCase(on: boolean) {
      matchCase = on;
      start();
    },
    step(forward: boolean) {
      if (!query) return;
      // output not yet read would make the places stale
      if (timer) {
        clearTimeout(timer);
        again();
      }
      const n = matches.length;
      if (!n) return;
      // with matches there is always a marked one (adopt)
      mark((index + (forward ? 1 : -1) + n) % n);
      tell();
    },
    /** The terminal was cleared: nothing stays marked. */
    cleared() {
      if (!subs.length) return;
      drop();
      term.clearSelection();
      read();
      adopt();
      tell();
    },
    close() {
      stop();
      drop();
      term.clearSelection();
    },
    /** The terminal goes. */
    dispose: stop,
  };
}
