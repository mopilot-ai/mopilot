// Types of shared/snooze.mjs.
export const WAKE_REASONS: readonly ['time', 'approval', 'question', 'failed'];
export type WakeReason = (typeof WAKE_REASONS)[number];
export const MAX_SNOOZE_MS: number;
export interface SnoozeChoice {
  id: 'hour' | 'evening' | 'tomorrow' | 'reset';
  label: string;
  until: number;
}
/** A chat's stored snooze: snoozed until `until`, or back (`back` says why) until it is opened. */
export interface Snooze {
  until: number | null;
  at: number;
  back: WakeReason | null;
}
export interface UsageLimit {
  at: number;
  resetsAt: number | null;
}
export function snoozeChoices(now: number, resetsAt?: number | null): SnoozeChoice[];
export function validUntil(until: unknown, now: number): until is number;
export function snoozeOf(raw: unknown): Snooze | null;
export function isSnoozed(raw: unknown): boolean;
export function isBack(raw: unknown): boolean;
export function limitOf(raw: unknown): UsageLimit | null;
export function timeLeft(at: number, now: number): string;
export function limitedWords(raw: unknown, now: number): { label: string; left: string } | null;
