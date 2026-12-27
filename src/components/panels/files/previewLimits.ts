// How long a text file the pane reads may be, and what a large notebook changes.
import type { FilePreviewKind } from '../../../../shared/filePreview.mjs';

export const TEXT_LIMIT = 400_000;
/** A notebook carries its pictures as text. */
export const NOTEBOOK_LIMIT = 10_000_000;
/** How often a large notebook is read again while the window shows. */
export const LARGE_WATCH_MS = 15_000;

export const textLimit = (kind: FilePreviewKind) => (kind === 'notebook' ? NOTEBOOK_LIMIT : TEXT_LIMIT);
/** A notebook over the text limit keeps its cells: no View source, and it is read less often. */
export const isLargeNotebook = (kind: FilePreviewKind, text: string) => kind === 'notebook' && text.length > TEXT_LIMIT;
