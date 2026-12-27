// Types for usageHistory.mjs: the readings kept for each login's plan windows.
export const HISTORY_EVERY_MS: number;
export const HISTORY_KEEP_MS: number;
export const HISTORY_MIN_READINGS: number;
export const HISTORY_MIN_SPAN_MS: number;
/** [time in ms, percent used] */
export type Reading = [at: number, used: number];
export type History = Record<string, Reading[]>;
export function seriesKey(harness: string, account: string, window: string): string;
export function readHistory(value: unknown): History;
export function recordReading(
  history: History,
  r: { harness: string; account: string; window: string; used: number; at: number },
  now?: number,
): History;
export function recordWindows(
  history: History,
  harness: string,
  account: string,
  windows: { label: string; usedPercent: number; resetsAt?: number | null }[],
  at: number,
  now?: number,
): History;
export function keepAccounts(history: History, harness: string, keep: (account: string) => boolean): History;
export function moveAccount(history: History, harness: string, from: string, to: string): History;
export function dailyPeaks(readings: Reading[], days: number, now: number): { day: string; peak: number | null }[];
export function hasEnough(windows: Reading[][]): boolean;
