// Types of quotedContext.mjs: what a sent message quotes, short enough for a phone's bubble.
import type { ParsedUserText } from './userText.d.mts';

/** `file` is the file's own name and `lines` its lines ("12", "12-14"); `note` is what you wrote about the quoted text. */
export type QuotedPart = { file?: string; lines?: string; text?: string; note?: string };
export function quotedParts(value: unknown): QuotedPart[];
export function quotedIn(parsed: Pick<ParsedUserText, 'annotations' | 'selections' | 'quotes'>): QuotedPart[];
