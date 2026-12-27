// Native block replacement escapes Chromium's retained list context and removes temporary history boundaries.
import { isEnabled } from './flags';

/** History can restore temporary boundaries or native chip placeholders; neither belongs to the draft. */
export function clearComposerBoundaries(editor: HTMLElement) {
  for (const node of editor.querySelectorAll('[data-composer-boundary], br[data-composer-placeholder]')) node.remove();
}

/**
 * A draft that ends in a newline (a quote waiting for the words under it) needs a node after it: without one the browser keeps
 * the caret before that newline, and the next key typed joins the line above. It goes after the caret, which does not move.
 * Behind `chat.replyToMessage` with the quotes that need it: off, the editor is drawn as before.
 */
export function holdTrailingNewline(editor: HTMLElement, text: string) {
  if (!text.endsWith('\n') || editor.lastChild?.nodeType !== Node.TEXT_NODE || !isEnabled('chat.replyToMessage')) return;
  const after = editor.ownerDocument.createElement('br');
  after.dataset.composerPlaceholder = '';
  editor.append(after);
}

export function hasComposerContent(range: Range) {
  const fragment = range.cloneContents();
  return !!fragment.textContent || !!fragment.querySelector('br, [data-skill-id], [data-session-token]');
}

export function selectsComposerContents(editor: HTMLElement, selected: Range) {
  const before = document.createRange();
  before.selectNodeContents(editor);
  before.setEnd(selected.startContainer, selected.startOffset);
  const after = document.createRange();
  after.selectNodeContents(editor);
  const { endContainer, endOffset } = selected;
  after.setStart(endContainer, endOffset);
  // Chromium ends Select All before the caret's placeholder in a final empty item or paragraph.
  const next = endContainer.childNodes[endOffset];
  if (
    next?.nodeName === 'BR' &&
    endContainer instanceof HTMLElement &&
    endContainer.matches('li, div, p') &&
    endContainer.childElementCount === 1 &&
    !endContainer.textContent
  )
    after.setStartAfter(next);
  return !hasComposerContent(before) && !hasComposerContent(after);
}

/** One native transaction replaces whole sibling blocks without inheriting the old list's start or type. */
export function replaceComposerBlocks(editor: HTMLElement, first: ChildNode, last: ChildNode, html: string) {
  const selection = window.getSelection()!;
  const original = selection.getRangeAt(0).cloneRange();
  const boundary = document.createElement('span');
  boundary.contentEditable = 'false';
  boundary.dataset.composerBoundary = '';
  const endBoundary = boundary.cloneNode() as HTMLElement;
  first.before(boundary);
  last.after(endBoundary);
  const range = document.createRange();
  range.setStartBefore(boundary);
  range.setEndAfter(endBoundary);
  selection.removeAllRanges();
  selection.addRange(range);
  const before = editor.innerHTML;
  let changed = false;
  try {
    // Chromium sometimes returns false after successfully inserting a skill's SVG.
    changed = document.execCommand('insertHTML', false, html) || editor.innerHTML !== before;
    return changed;
  } finally {
    boundary.remove();
    endBoundary.remove();
    if (!changed) {
      selection.removeAllRanges();
      selection.addRange(original);
    }
  }
}

/** Full-draft structured paste owns the old blocks; partial paste retains the current item's context. */
export function pasteComposerBlocks(editor: HTMLElement, html: string) {
  const selection = window.getSelection();
  if (
    selection?.rangeCount &&
    !selection.isCollapsed &&
    editor.contains(selection.anchorNode) &&
    editor.contains(selection.focusNode) &&
    selectsComposerContents(editor, selection.getRangeAt(0))
  )
    return replaceComposerBlocks(editor, editor.firstChild!, editor.lastChild!, html);
  return document.execCommand('insertHTML', false, html);
}

/**
 * The blocks the editor makes for lines of text (one div a line, an empty line as a div holding a break), as markup for a single
 * insertHTML: the text reads back as it was, empty lines, leading spaces, tabs, markup characters and a final newline included.
 */
export function composerLinesHtml(text: string) {
  const holder = document.createElement('div');
  for (const line of text.split('\n')) {
    const block = document.createElement('div');
    if (line) block.textContent = line;
    else block.append(document.createElement('br'));
    holder.append(block);
  }
  return holder.innerHTML;
}
