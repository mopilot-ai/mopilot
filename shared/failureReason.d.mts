// Types for failureReason.mjs: why an agent could not answer, as the fallback chain reads it.
export type FailureReason = 'usage-limit' | 'overload' | 'signed-out' | 'will-not-start' | 'model-gone' | 'other';
export function usageLimitFailure(signal: unknown, message: unknown): boolean;
export function usageLimitNote(turn: unknown): { type: string; id: string; kind: string; text: string } | null;
export const FAILURE_REASONS: readonly FailureReason[];
export const CLAUDE_USAGE_LIMIT_PREFIXES: readonly string[];
export function failureReason(failure: { signal?: unknown; message?: unknown; phase?: 'turn' | 'start' }): FailureReason;
export function failurePhrase(label: string, reason: string): string;
