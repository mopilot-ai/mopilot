// The Files pane's code editor, a CodeMirror 6 view loaded only when a file's code first shows (FileCode.tsx): the text and its edits, language, word wrap, blame, marked lines, find, go to line, Tab and ⌘S.
import { Annotation, Compartment, EditorSelection, EditorState, Prec, Transaction, type Extension } from '@codemirror/state';
import { drawSelection, dropCursor, EditorView, highlightActiveLineGutter, keymap, lineNumbers, type Command } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentMore, isolateHistory } from '@codemirror/commands';
import { bracketMatching, indentOnInput, indentUnit as indentUnitFacet, type LanguageDescription } from '@codemirror/language';
import type { BlameLine } from '../../../../lib/gitBlame';
import { noteIgnored } from '../../../../lib/ignored';
import { fileEditorLook } from './editorTheme';
import { languageFor, loadLanguage } from './editorLanguage';
import type { LspStatus, askServer } from './editorLsp';
import type { Location, LookupKind } from '../../../../lib/codeNav';
import { placeAt, targetLine } from '../../../../lib/codeNav';
import { isMac } from '../../../../lib/platform';
import { navKeys } from '../../../../lib/fileNav';
import { serverForLanguage } from '../../../../../shared/languageServers.mjs';
import { blameGutter } from './editorBlame';
import { editorMarks, findInEditor, setMarkedLines, setQuotedLines, type QuotedText } from './editorMarks';

export type CodeEditorOptions = {
  /** the text shown, with \n endings */
  doc: string;
  /** the file's name: its language, and the editor's label ("Edit a.ts") */
  name: string;
  /** the highlighter's language id for it (src/lib/highlight.ts), when its name alone names none */
  lang: string;
  wrap: boolean;
  /** each edit the user makes, as the whole text */
  onChange: (text: string) => void;
  onSave: () => void;
  /** F12 or ⌘-click (definition) and ⇧F12 (references), at `offset` */
  onLookup?: (kind: LookupKind, offset: number) => void;
  /** the languages to choose from (CodeMirror's own by default) */
  languages?: readonly LanguageDescription[];
};

export type CodeEditor = {
  view: EditorView;
  /** shows `text` when the file changed under the editor (a reload, a discard): not an edit of the user's */
  setText: (text: string) => void;
  setWrap: (wrap: boolean) => void;
  /** the blame gutter's lines, or null for no gutter */
  setBlame: (lines: BlameLine[] | null) => void;
  /** marks lines `first`–`last` (0: none) and scrolls to them when `scroll`: `start` for a range, else centered */
  markLines: (first: number, last: number, scroll: boolean) => void;
  find: (needle: string, index: number, reveal: boolean) => number;
  /** marks the lines the chat's draft quotes */
  markQuoted: (quotes: QuotedText[]) => void;
  /** leaves the caret at the end of the selection, so a quoted range shows as its mark alone */
  clearSelection: () => void;
  /** the text selected, its 1-based lines and where it shows; null for none, or one scrolled out of sight */
  selectedLines: () => { text: string; startLine: number; endLine: number; rect: DOMRect } | null;
  /** puts the caret at the start of 1-based `line`, with focus */
  goTo: (line: number) => void;
  /** where the caret is: its offset, 1-based line and 0-based column */
  caret: () => { offset: number; line: number; column: number };
  /** puts the caret at `column` of `line`, or of the nearest line that still holds `word`, centered; the focus is its caller's */
  goToPlace: (line: number, column: number, word?: string) => number;
  /** the language server's definition of or references to what is at `offset`; null when it has no answer */
  ask: (kind: LookupKind, offset: number) => Promise<Location[] | null>;
  /** resolves once the file's language is loaded (or there is none) */
  language: Promise<void>;
  /**
   * Connects the editor to its language's server under `root` (its client loaded only then) and reports how that goes;
   * returns what disconnects it. A language with no server reports `none` and loads nothing.
   */
  connectLanguageServer: (target: ServerTarget, onStatus: (status: ServerStatus) => void) => () => void;
  destroy: () => void;
};

/** Where an editor's language server works: its folder and the file's path. */
export type ServerTarget = { root: string; path: string };
/** What the editor says about its language server: `none` when its language has none MoPilot knows. */
export type ServerStatus = LspStatus | { kind: 'none'; language: string };

/** What Tab inserts: a tab in a file indented with tabs, else two spaces. */
export const indentUnit = (text: string) => (/^\t/m.test(text) ? '\t' : '  ');

/** A change the file made, not the user: it is shown but makes no edit. */
const external = Annotation.define<boolean>();

/** Tab indents as an editor does: the file's unit at the caret, or each selected line; ⇧Tab still leaves the field. */
const insertIndent: Command = (view) => {
  if (!view.state.selection.ranges.every((r) => r.empty)) return indentMore(view);
  view.dispatch(view.state.replaceSelection(view.state.facet(indentUnitFacet)), { userEvent: 'input.indent', scrollIntoView: true });
  return true;
};

/** ⌘S, or Ctrl-S off the Mac (and with both held): Save, whatever the platform's own modifier. */
const isSaveKey = (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's';

/** The smallest change from `from` to `to`: only what differs, so the caret and undo outside it stay. */
export function textChange(from: string, to: string) {
  let start = 0;
  const max = Math.min(from.length, to.length);
  while (start < max && from.charCodeAt(start) === to.charCodeAt(start)) start++;
  let end = 0;
  while (end < max - start && from.charCodeAt(from.length - 1 - end) === to.charCodeAt(to.length - 1 - end)) end++;
  return { from: start, to: from.length - end, insert: to.slice(start, to.length - end) };
}

export function createCodeEditor(parent: HTMLElement, options: CodeEditorOptions): CodeEditor {
  const language = new Compartment();
  const wrapping = new Compartment();
  const blame = new Compartment();
  const indent = new Compartment();
  const server = new Compartment();
  let lsp: typeof askServer | null = null;
  const lookupKey = (kind: LookupKind) => (view: EditorView) => {
    options.onLookup?.(kind, view.state.selection.main.head);
    return true;
  };
  const wrapWith = (wrap: boolean): Extension => (wrap ? EditorView.lineWrapping : []);
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: options.doc,
      extensions: [
        blame.of([]),
        lineNumbers(),
        highlightActiveLineGutter(),
        history(),
        drawSelection(),
        dropCursor(),
        indentOnInput(),
        bracketMatching(),
        indent.of(indentUnitFacet.of(indentUnit(options.doc))),
        wrapping.of(wrapWith(options.wrap)),
        language.of([]),
        server.of([]),
        editorMarks,
        fileEditorLook,
        EditorView.contentAttributes.of({
          'aria-label': `Edit ${options.name}`,
          spellcheck: 'false',
          autocapitalize: 'off',
          autocorrect: 'off',
        }),
        Prec.highest(
          EditorView.domEventHandlers({
            keydown: (e) => {
              if (e.isComposing || !isSaveKey(e)) return false;
              e.preventDefault();
              options.onSave();
              return true;
            },
          }),
        ),
        EditorView.domEventHandlers({
          mousedown: (e, view) => {
            if (!options.onLookup || e.button !== 0 || !e[navKeys(isMac).click]) return false;
            const offset = view.posAtCoords({ x: e.clientX, y: e.clientY });
            if (offset == null) return false;
            e.preventDefault();
            // no default, no focus: the person is in the code now, wherever they typed before
            view.focus();
            view.dispatch({ selection: EditorSelection.cursor(offset) });
            options.onLookup('definition', offset);
            return true;
          },
        }),
        keymap.of([
          { key: 'F12', run: lookupKey('definition') },
          { key: 'Shift-F12', run: lookupKey('references') },
          { key: 'Tab', run: insertIndent },
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && !u.transactions.some((tr) => tr.annotation(external))) options.onChange(u.state.doc.toString());
        }),
      ],
    }),
  });
  let alive = true;
  return {
    view,
    setText(text) {
      const shown = view.state.doc.toString();
      if (shown === text) return;
      view.dispatch({
        changes: textChange(shown, text),
        effects: indent.reconfigure(indentUnitFacet.of(indentUnit(text))),
        // kept out of undo, and apart from the typing around it: an undo never takes back an agent's write or a reload
        // (that would make a draft reverting it, saved over the file with no question)
        annotations: [external.of(true), Transaction.addToHistory.of(false), isolateHistory.of('full')],
      });
    },
    setWrap: (wrap) => view.dispatch({ effects: wrapping.reconfigure(wrapWith(wrap)) }),
    setBlame: (lines) => view.dispatch({ effects: blame.reconfigure(lines ? blameGutter(lines) : []) }),
    markLines(first, last, scroll) {
      const effects = [setMarkedLines.of({ first, last })];
      const line = first > 0 && first <= view.state.doc.lines ? view.state.doc.line(first) : null;
      view.dispatch({
        effects: line && scroll ? [...effects, EditorView.scrollIntoView(line.from, { y: last > first ? 'start' : 'center' })] : effects,
      });
      if (scroll && !line) view.scrollDOM.scrollTop = 0;
    },
    find: (needle, index, reveal) => findInEditor(view, needle, index, reveal),
    markQuoted: (quotes) => view.dispatch({ effects: setQuotedLines.of(quotes) }),
    clearSelection: () => view.dispatch({ selection: EditorSelection.cursor(view.state.selection.main.head) }),
    selectedLines() {
      const { from, to } = view.state.selection.main;
      const text = view.state.sliceDoc(from, to);
      if (!text.trim()) return null;
      const a = view.coordsAtPos(from);
      const b = view.coordsAtPos(to);
      const top = a ?? b;
      const bottom = b ?? a;
      if (!top || !bottom) return null;
      const startLine = view.state.doc.lineAt(from).number;
      // a selection that ends at the start of a line leaves that line out
      const end = view.state.doc.lineAt(to);
      const endLine = to === end.from && end.number > startLine ? end.number - 1 : end.number;
      // around the whole selection, so the bar stands clear of the selected lines
      const left = Math.min(top.left, bottom.left);
      const width = Math.max(top.right, bottom.right) - left;
      return { text, startLine, endLine, rect: new DOMRect(left, top.top, width, bottom.bottom - top.top) };
    },
    goTo(line) {
      view.focus();
      view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(line).from) });
    },
    caret() {
      const offset = view.state.selection.main.head;
      return { offset, ...placeAt(view.state.doc.toString(), offset) };
    },
    goToPlace(line, column, word) {
      const { doc } = view.state;
      const at = doc.line(targetLine(doc.toString().split('\n'), line, word));
      const offset = Math.min(at.from + column, at.to);
      view.dispatch({ selection: EditorSelection.cursor(offset), effects: EditorView.scrollIntoView(offset, { y: 'center' }) });
      return at.number;
    },
    ask: async (kind, offset) => (lsp ? lsp(view, kind, offset) : null),
    language: loadLanguage(options.name, options.lang, options.languages).then(
      (ext) => {
        if (alive && ext) view.dispatch({ effects: language.reconfigure(ext) });
      },
      // a language that fails to load leaves the file plain, still editable
      (error) => noteIgnored('load the file editor’s language', error),
    ),
    connectLanguageServer(target, onStatus) {
      if (!serverForLanguage(options.lang)) {
        // a file of no known language (plain text) has nothing to say about it
        const named = languageFor(options.name, options.lang, options.languages)?.name;
        if (named) onStatus({ kind: 'none', language: named });
        return () => undefined;
      }
      let detach: (() => void) | null = null;
      let connected = true;
      void import('./editorLsp').then(({ attachLanguageServer, askServer }) => {
        if (!connected || !alive) return;
        lsp = askServer;
        detach = attachLanguageServer(
          {
            ...target,
            view,
            lang: options.lang,
            // a closed editor's protocol plugin went with it (its file was closed on the server then)
            install: (ext) => alive && view.dispatch({ effects: server.reconfigure(ext as Extension) }),
          },
          onStatus,
        );
      });
      return () => {
        connected = false;
        detach?.();
      };
    },
    destroy() {
      alive = false;
      view.destroy();
    },
  };
}
