// Types of fileQuotes.mjs: quoted lines of a file as they are sent and read back.
/** Where a quote comes from: an absolute path on the machine the chat runs on, and its 1-based, inclusive lines. */
export type FileQuoteRange = { path: string; startLine: number; endLine: number; truncated?: boolean };
export type FileQuoteText = FileQuoteRange & { text: string };
export const FILE_QUOTES_HEADING: string;
export const FILE_QUOTE_MAX: number;
export function cutFileQuote(text: string): { text: string; truncated?: boolean };
export function quoteLines(q: { startLine: number; endLine: number }): string;
export function formatFileQuotes(quotes: FileQuoteText[]): string;
export function parseFileQuotes(preamble: string): FileQuoteText[];
export function locateFileQuote(
  content: string,
  quote: { text: string; startLine: number; endLine: number },
): { first: number; last: number } | null;
