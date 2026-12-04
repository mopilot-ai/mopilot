// Types for fallbackChain.mjs: the user's fallback order and what comes next in it.
export const MAX_FALLBACK_STEPS: number;
export const NEARLY_EXHAUSTED: number;
export interface FallbackStep {
  harness: string;
  account: string | null;
}
export function loginKey(step: FallbackStep): string;
export function fallbackStep(value: unknown): FallbackStep | null;
export function savedFallbackSteps(prefs: { fallbackChain?: unknown } | null | undefined): FallbackStep[];
export function fallbackSteps(prefs: { fallbackOn?: unknown; fallbackChain?: unknown } | null | undefined): FallbackStep[];
export function nextSteps(o: {
  steps: FallbackStep[];
  current: string;
  tried?: readonly string[];
  resting: (key: string) => boolean;
}): FallbackStep[];
export interface FallbackPlace extends FallbackStep {
  label: string;
  /** on the chat's first choice: whether the chat itself was pinned to that login */
  pinned?: boolean;
  model?: string | null;
}
/** A chat's move along the order (meta `fallback`, electron/session/fallbackMoves.cjs). */
export interface FallbackRecord {
  home: FallbackPlace;
  on: FallbackPlace;
  reason: string;
  tried: string[];
  at: number;
  pending?: boolean;
  returning?: boolean;
  declined?: boolean;
}
export function fallbackNotice(record: FallbackRecord | null | undefined): string | null;
