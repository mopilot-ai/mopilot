// The Files pane editor's look: CodeMirror's chrome and syntax colors drawn from the app's tokens (src/styles/tokens.css), so light and dark follow the app's theme.
import { EditorView } from '@codemirror/view';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';

const v = (name: string) => `var(--syntax-${name})`;

/** Token colors, the same families the app's code blocks use (src/lib/highlightEngine.ts's codex themes). */
export const fileHighlightStyle = HighlightStyle.define([
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: v('comment') },
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword], color: v('keyword') },
  {
    tag: [t.definitionKeyword, t.modifier, t.function(t.variableName), t.function(t.propertyName), t.macroName],
    color: v('function'),
  },
  { tag: [t.attributeName, t.special(t.variableName)], color: v('param') },
  { tag: [t.operator, t.derefOperator, t.arithmeticOperator, t.logicOperator, t.compareOperator], color: v('operator') },
  { tag: [t.punctuation, t.bracket, t.separator], color: v('punctuation') },
  { tag: [t.string, t.special(t.string), t.regexp, t.character], color: v('string') },
  { tag: [t.number, t.bool, t.null, t.atom, t.constant(t.variableName)], color: v('constant') },
  { tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName)], color: v('type') },
  { tag: [t.tagName, t.angleBracket], color: v('tag') },
  { tag: [t.propertyName, t.labelName], color: v('property') },
  { tag: t.heading, color: v('function'), fontWeight: 'bold' },
  { tag: t.strong, fontWeight: 'bold' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.link, color: 'var(--accent)', textDecoration: 'underline' },
  { tag: t.invalid, color: 'var(--red-text)' },
]);

/** The editor's chrome: the pane's own background and text, its mono font, and the accent for the caret and selection. */
export const fileEditorTheme = EditorView.theme({
  '&': { height: '100%', color: 'var(--text)', backgroundColor: 'transparent', fontSize: 'inherit' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.55' },
  '.cm-content': { padding: '12px 0', caretColor: 'var(--text)', tabSize: '4' },
  '.cm-line': { padding: '0 8px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'color-mix(in srgb, var(--accent) 30%, transparent)',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--main)',
    color: 'var(--text-4)',
    borderRight: '0.5px solid var(--hairline-strong)',
  },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 8px 0 12px' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text-2)' },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': {
    backgroundColor: 'color-mix(in srgb, var(--accent) 22%, transparent)',
  },
  '.cm-find-match': { backgroundColor: 'color-mix(in srgb, var(--yellow) 32%, transparent)' },
  '.cm-find-current': { backgroundColor: 'color-mix(in srgb, var(--yellow) 60%, transparent)' },
  // a language server's hover, completion and diagnostics, on the app's surfaces
  '.cm-tooltip': {
    backgroundColor: 'var(--sidebar)',
    color: 'var(--text)',
    border: '0.5px solid var(--hairline-strong)',
    borderRadius: '6px',
  },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent-soft)', color: 'var(--text)' },
  '.cm-tooltip.cm-lsp-documentation, .cm-lsp-hover-tooltip': {
    maxWidth: '520px',
    maxHeight: '320px',
    overflow: 'auto',
    padding: '4px 8px',
  },
  '.cm-diagnostic-error': { borderLeftColor: 'var(--red)' },
  '.cm-diagnostic-warning': { borderLeftColor: 'var(--orange)' },
  '.cm-diagnostic-info, .cm-diagnostic-hint': { borderLeftColor: 'var(--accent)' },
});

export const fileEditorLook = [fileEditorTheme, syntaxHighlighting(fileHighlightStyle)];
