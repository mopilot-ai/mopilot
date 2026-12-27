import type { TurnState } from './model/store';

/** A turn as a record keeps it: only its items are read, and a record's items are looser than the live ones. */
type Item = { type: string; [key: string]: unknown };
type Turn = { items: Item[] };
export const userText: (t: Pick<TurnState, 'items'>) => string;
export const finalText: (t: Pick<TurnState, 'items'>) => string;
export const turnMessageTexts: (turn: TurnState) => { user: string; reply: string };
export const COMPACTED_STEP: string;
export function turnFacts(t: Turn): { user: string; fin: string; compaction: string | null };
export function renderTurn(t: Turn, n: number, full: boolean, facts: { user: string; fin: string; compaction: string | null }): string;
/** What the user pointed at in a turn's items, one line each. */
export function pointedLines(items: Item[]): string[];
/** The agent's replies in a turn before its last one. */
export function midReplies(items: Item[]): string[];
export function imagesOf(item: Item): { path: string | null }[];
/** The pictures of a handoff's turns, oldest first, with the turn each was sent in. */
export function historyImages(turns: Turn[], firstNumber: number): { n: number; path: string | null }[];
/** The turns written in full for a file. */
export function fullHistoryText(turns: Turn[], firstNumber: number): string;
