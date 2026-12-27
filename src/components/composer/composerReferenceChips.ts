// The chips a draft shows for the chats, browser tabs and files it refers to: finding them in its text, drawing them, inserting text with them and taking one out.
import { hasManyLines } from '../../../shared/pastedText.mjs';
import { tabMentions } from '../../../shared/tabMentions.mjs';
import { composerLinesHtml, pasteComposerBlocks } from '../../lib/composerBlockEdit';
import { restoreComposerLists } from '../../lib/composerLists';
import { fileBaseName } from '../../lib/fileIcon';
import { fileMentions } from '../../lib/fileMentions';
import { t } from '../../lib/i18n';
import { sessionMentions } from '../../lib/sessionMentions';

type Reference =
  | (ReturnType<typeof sessionMentions>[number] & { kind: 'chat' })
  | (ReturnType<typeof tabMentions>[number] & { kind: 'tab' })
  | { kind: 'file'; start: number; end: number; token: string; title: string; path: string };

/**
 * Chat, browser tab and `@path` file references in a draft, in order; each stays an atomic chip holding its serialized
 * token. A file mention is one only outside a chat or tab token (fileMentions already skips markdown links).
 */
export function references(text: string): Reference[] {
  const tokens: Reference[] = [
    ...sessionMentions(text).map((m) => ({ ...m, kind: 'chat' as const })),
    ...tabMentions(text).map((m) => ({ ...m, kind: 'tab' as const })),
  ];
  const files = fileMentions(text).map((m) => ({ ...m, kind: 'file' as const, title: m.token }));
  return [...tokens, ...files].sort((a, b) => a.start - b.start);
}

/** Render serialized references with DOM text APIs, so titles cannot inject markup. */
export function referenceFragment(text: string, hosts?: HTMLElement[]) {
  const out = document.createDocumentFragment();
  let at = 0;
  for (const m of references(text)) {
    out.append(document.createTextNode(text.slice(at, m.start)));
    const token = document.createElement('span');
    token.className =
      m.kind === 'tab' ? 'composer-session-token composer-tab-token' : m.kind === 'file' ? 'composer-file-token' : 'composer-session-token';
    token.dataset.sessionToken = m.token;
    if (m.kind === 'file') token.dataset.filePath = m.path;
    token.contentEditable = 'false';
    if (m.kind === 'file') {
      // the chip shows the file's icon and name; the token it serializes to keeps the whole path
      const icon = document.createElement('span');
      icon.className = 'composer-file-icon';
      // React draws the icon into this host (a portal, as a skill chip's); a pasted fragment gets it when the draft is redrawn
      icon.dataset.fileIconPath = m.path;
      hosts?.push(icon);
      const name = document.createElement('span');
      name.textContent = fileBaseName(m.path.replaceAll('\\', '/'));
      token.append(icon, name);
    } else token.textContent = m.title;
    if (m.kind === 'tab' && (m.held || m.later)) {
      // a tab added with "Chrome tab": its × takes it out again (CSS draws the sign, so the chip's text stays its title)
      const remove = document.createElement('span');
      remove.className = 'composer-tab-remove';
      remove.setAttribute('role', 'button');
      remove.setAttribute('aria-label', t('Remove {0}', [m.title]));
      token.append(remove);
    }
    const tab = m.kind === 'tab' && (m.later ? 'You pick it in Chrome after you send' : `${m.title}\n${m.url}`);
    token.title = tab || (m.kind === 'file' ? m.path : m.title);
    out.append(token);
    at = m.end;
  }
  out.append(document.createTextNode(text.slice(at)));
  return out;
}

/** Put cleaned text where the caret is, as a small paste does: a mention in it becomes its chip, a list keeps its shape. */
export function insertComposerText(el: HTMLElement | null, text: string) {
  const container = document.createElement('div');
  container.append(referenceFragment(text));
  if (restoreComposerLists(container) || references(text).length) pasteComposerBlocks(el as HTMLElement, container.innerHTML);
  // one line per paragraph split would take seconds for thousands of lines: the blocks the editor makes go in as one edit
  else if (hasManyLines(text)) pasteComposerBlocks(el as HTMLElement, composerLinesHtml(text));
  else document.execCommand('insertText', false, text);
}

/** The × of a chip: it goes as if deleted, with the space after it, and undo brings it back. */
export function removeReferenceChip(el: HTMLElement, chip: HTMLElement) {
  el.focus();
  const range = document.createRange();
  range.selectNode(chip);
  const after = chip.nextSibling;
  if (after?.nodeType === Node.TEXT_NODE && after.nodeValue!.startsWith(' ')) range.setEnd(after, 1);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  document.execCommand('delete');
}
