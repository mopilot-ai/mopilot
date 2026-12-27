// Selection and annotation attachments in a draft: creating, editing and removing quoted text and its note.

import type { Attachment } from '../../shared/model/store';
import type { DiffCommentRange, DiffSide } from '../../shared/diffComments.mjs';
import type { ParsedUserText } from '../../shared/userText.mjs';
import { cutFileQuote, type FileQuoteText } from '../../shared/fileQuotes.mjs';

export function selectionAttachment(text: string): Attachment {
  return { kind: 'selection', path: '', name: 'Selection', text };
}

/** A chip for lines quoted from a file: the text as it was seen, cut at the quotes' limit. */
export function quoteAttachment({ text, path, startLine, endLine, truncated }: FileQuoteText): Attachment {
  const cut = cutFileQuote(text);
  const quote = { id: crypto.randomUUID(), path, startLine, endLine, ...((truncated || cut.truncated) && { truncated: true }) };
  return { ...selectionAttachment(cut.text), name: 'File quote', quote };
}

/** The selections the numbered pill lists; a file quote has a chip of its own. */
export const listedSelection = (a: Attachment) => a.kind === 'selection' && !a.quote;

export function annotationAttachment(text: string, source?: Attachment['source'], annotation = ''): Attachment {
  return { ...selectionAttachment(text), name: 'Annotation', annotation, annotationId: crypto.randomUUID(), source };
}

/** A comment on a range of diff lines; its hunk is the quoted text. */
export function diffCommentAttachment(diff: DiffCommentRange, comment: string): Attachment {
  return { ...annotationAttachment(diff.hunk, undefined, comment), name: 'Diff comment', diff };
}

/** The range a sent diff comment named (`Lines: 3-4` and `Side: R`, or `L5-R7` and `L-R`), or null when it can't be read. */
function sentRange({ path, workspace, lines, side }: { path: string; workspace?: string; lines: string; side: string }, hunk: string) {
  const [startSide, endSide = startSide] = side.split('-') as DiffSide[];
  const [startLine, endLine = startLine] = lines.split('-').map((line) => Number(line.replace(/^[LR]/, '')));
  if (!startLine || !endLine) return null;
  return { path, ...(workspace && { workspace }), startSide, startLine, endSide, endLine, hunk };
}

/**
 * The response annotations and diff comments of a sent message, as the draft attachments that send them again; null
 * when one can't be rebuilt. A question the message answered is not one of them.
 */
export function sentAnnotations({
  annotations,
  questionReply,
}: Pick<ParsedUserText, 'annotations' | 'questionReply'>): Attachment[] | null {
  const out: Attachment[] = [];
  for (const [i, { text, annotation = '', file }] of annotations.entries()) {
    if (i === questionReply?.annotationIndex) continue;
    if (!file) {
      out.push(annotationAttachment(text, undefined, annotation));
      continue;
    }
    const diff = sentRange(file, text);
    if (!diff) return null;
    out.push(diffCommentAttachment(diff, annotation));
  }
  return out;
}

export function updateAnnotation(items: Attachment[], id: string, annotation: string): Attachment[] {
  return items.map((item) => (item.annotationId === id ? { ...item, annotation } : item));
}

export function removeAnnotation(items: Attachment[], id: string): Attachment[] {
  return items.filter((item) => item.annotationId !== id);
}

export function editSelection(items: Attachment[], index: number, annotation: string): Attachment[] {
  const selected = items.filter(listedSelection)[index];
  return items.map((a) => (a === selected ? { ...a, annotation, annotationId: a.annotationId ?? crypto.randomUUID() } : a));
}

export function removeSelection(items: Attachment[], index: number): Attachment[] {
  const selected = items.filter(listedSelection)[index];
  return items.filter((a) => a !== selected);
}
