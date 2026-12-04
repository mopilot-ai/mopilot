// Types for shared/quotedReply.mjs.
export function quoteBlocks(text: string): { blocks: string[]; rest: string } | null;
export function splitQuote(text: string): { quote: string; rest: string } | null;
export const QUOTE_MAX: number;
export function quotedWords(text: string): string[];
export function quoteOf(words: string): string;
export function withQuote(draft: string, words: string): string;
export function ownWords(message: string): string;
export function asQuoted(words: string): string;
export function attributed(author: string, words: string): string;
export function quoteParts(quote: string, agents: string[]): { role: 'you' | 'agent' | null; words: string };
export function findQuoted(messages: { text: string; role: string }[], quote: string, agents?: string[]): number;
