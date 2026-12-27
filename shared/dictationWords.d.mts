export interface VocabularyEntry {
  term: string;
  heard: string[];
  /** a project's folder; without it the entry holds for every project */
  folder?: string;
}
export const MAX_ENTRIES: number;
export const MAX_WORD: number;
export const MAX_HEARD: number;
export const MAX_HINTS: number;
export const MAX_HINT_CHARS: number;
export function cleanEntry(raw: unknown): VocabularyEntry | null;
export function cleanEntries(raw: unknown): VocabularyEntry[];
export function splitHeard(text: string): string[];
export function parseLines(text: string, folder?: string): VocabularyEntry[];
export function addEntries(list: unknown, added: VocabularyEntry[]): { list: VocabularyEntry[]; left: number };
export function replaceEntry(list: unknown, at: number, entry: VocabularyEntry): VocabularyEntry[];
export function entriesFor(list: unknown, folder?: string): VocabularyEntry[];
export function applyVocabulary(text: string, list: unknown, folder?: string): string;
export function hintsFor(list: unknown, folder?: string): string[];
export function cleanHints(raw: unknown): string[];
