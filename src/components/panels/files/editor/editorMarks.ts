// The Files pane editor's marks: the cited (or gone-to) lines, kept on their line numbers as the text changes, and find in file's matches, the current one set apart.
import { StateEffect, StateField, type EditorState, type Range } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';
import { locateFileQuote } from '../../../../../shared/fileQuotes.mjs';
import { foldText, occurrences } from '../../../../lib/textFind';

/** The lines to mark, 1-based and inclusive; 0 marks none. */
export type MarkedLines = { first: number; last: number };
export const setMarkedLines = StateEffect.define<MarkedLines>();

const markedLines = StateField.define<MarkedLines>({
  create: () => ({ first: 0, last: 0 }),
  update: (value, tr) => tr.effects.reduce((v, e) => (e.is(setMarkedLines) ? e.value : v), value),
});

const target = Decoration.line({ class: 'file-preview-target' });

/** What the chat's draft quotes: each mark goes where its text stands now, however the lines above it move. */
export type QuotedText = { text: string; startLine: number; endLine: number };
export const setQuotedLines = StateEffect.define<QuotedText[]>();
const quotedLines = StateField.define<QuotedText[]>({
  create: () => [],
  update: (value, tr) => tr.effects.reduce((v, e) => (e.is(setQuotedLines) ? e.value : v), value),
});
const quoted = Decoration.line({ class: 'file-preview-quoted' });
function quoteMarks(state: EditorState): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const quotes = state.field(quotedLines);
  const content = quotes.length ? state.doc.toString() : '';
  for (const quote of quotes) {
    const found = locateFileQuote(content, quote);
    for (let n = found?.first ?? 1; found && n <= Math.min(found.last, state.doc.lines); n++)
      ranges.push(quoted.range(state.doc.line(n).from));
  }
  return Decoration.set(ranges, true);
}

/** Line marks for the marked lines that the text still has, drawn again by number after any change (a reload). */
function lineMarks(state: EditorState): DecorationSet {
  const { first, last } = state.field(markedLines);
  const ranges: Range<Decoration>[] = [];
  for (let n = first; n > 0 && n <= Math.min(last, state.doc.lines); n++) ranges.push(target.range(state.doc.line(n).from));
  return Decoration.set(ranges);
}

/** Where `needle` (folded, src/lib/textFind.ts) occurs in `text`: each match's start and end in the text itself. */
export function findRanges(text: string, needle: string): { from: number; to: number }[] {
  const folded = foldText(text);
  return occurrences(folded.text, needle).map((i) => {
    const last = folded.at[i + needle.length - 1];
    return { from: folded.at[i], to: last + String.fromCodePoint(text.codePointAt(last)!).length };
  });
}

const setFound = StateEffect.define<DecorationSet>();
const found = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (value, tr) => tr.effects.reduce((v, e) => (e.is(setFound) ? e.value : v), value.map(tr.changes)),
  provide: (f) => EditorView.decorations.from(f),
});
const match = Decoration.mark({ class: 'cm-find-match' });
const current = Decoration.mark({ class: 'cm-find-current' });

/**
 * Finds `needle` in the editor's text: every match marked and the one at `index` (clamped) set apart, scrolled to when
 * `reveal`. Returns how many there are; an empty needle clears the marks.
 */
export function findInEditor(view: EditorView, needle: string, index: number, reveal: boolean): number {
  const ranges = needle ? findRanges(view.state.doc.toString(), needle) : [];
  const at = Math.min(index, ranges.length - 1);
  const decorations = Decoration.set(ranges.map((r, i) => (i === at ? current : match).range(r.from, r.to)));
  const effects: StateEffect<unknown>[] = [setFound.of(decorations)];
  if (reveal && at >= 0) effects.push(EditorView.scrollIntoView(ranges[at].from, { y: 'center' }));
  view.dispatch({ effects });
  return ranges.length;
}

export const editorMarks = [
  markedLines,
  EditorView.decorations.compute([markedLines, 'doc'], lineMarks),
  quotedLines,
  EditorView.decorations.compute([quotedLines, 'doc'], quoteMarks),
  found,
];
