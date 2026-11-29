// The Files pane editor in UI tests (src/components/panels/files/editor/codeEditor.ts): the CodeMirror view an element is in, the text it shows, and typing into it as the user does.
import { EditorView } from '@codemirror/view';

/** The editor in (or around) `el`, if one shows. */
export function editorView(el: ParentNode | Element): EditorView | null {
  const root = (el as Element).closest?.('.cm-editor') ?? el.querySelector('.cm-editor');
  return root ? EditorView.findFromDOM(root as HTMLElement) : null;
}

/** The text the editor under `host` shows, undefined while none shows. */
export const shownCode = (host: ParentNode) => editorView(host)?.state.doc.toString();

/** Replaces the editor's whole text with `value` as typing does (an edit of the user's, not the file's). */
export function typeCode(el: Element, value: string) {
  const view = editorView(el)!;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value }, userEvent: 'input.type' });
}

/** Each place an editor was asked to scroll to, in order: the position and where in the view (`start`, `center`). */
export const editorScrolls: { pos: number; y: string | undefined }[] = [];
const scrollIntoView = EditorView.scrollIntoView;
EditorView.scrollIntoView = (pos, options) => {
  editorScrolls.push({ pos: typeof pos === 'number' ? pos : pos.head, y: options?.y });
  return scrollIntoView(pos, options);
};

/** The lines (their text) the editor under `host` scrolled to since `editorScrolls` was last emptied, and how. */
export function scrolledLines(host: ParentNode) {
  const view = editorView(host)!;
  return editorScrolls.map((s) => ({ line: view.state.doc.lineAt(s.pos).text, y: s.y }));
}
