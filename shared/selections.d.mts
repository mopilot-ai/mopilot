import type { DiffCommentRange } from './diffComments.mjs';
import type { FileQuoteRange } from './fileQuotes.mjs';
export type SelectedContext =
  | string
  | { text?: string; annotation?: string; annotationId?: string; diff?: DiffCommentRange; quote?: FileQuoteRange };
export function withSelections(prompt: string, selections: SelectedContext[]): string;
