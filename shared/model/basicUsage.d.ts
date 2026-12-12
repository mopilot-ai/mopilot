// A basic harness's plan usage as main reads it (electron/harness/planUsage) and every window keeps it (AppState.basicUsage).
import type { UsageWindow } from './harness';

/**
 * A basic harness's plan usage as main last read it: its windows, or why there are none.
 * fetchState absent: no read yet, only a quota notice's reset is known.
 */
export interface BasicUsage {
  windows: UsageWindow[];
  /** when the windows were measured (ms); 0: never */
  at: number;
  attemptedAt: number;
  /** success: its windows; unavailable: nothing to meter (fetchError says why); error: the read failed, windows are the last good ones */
  fetchState?: 'success' | 'unavailable' | 'error';
  fetchError?: string | null;
  plan: string | null;
  /** a quota notice said it is out until then (ms) */
  limitedUntil?: number;
}

/** What a harness itself counted on this computer over its last `days`, terminal sessions included. */
export interface LocalUsage {
  days: number;
  tokens: number;
  /** the cost it reports (USD); null when it reports none */
  costUsd: number | null;
  /** when it was counted (ms) */
  at: number;
}

/** Every basic harness's plan usage: the admitted ones MoPilot can read, and what it last read. */
export interface BasicUsagePayload {
  readable: string[];
  /** those whose windows meter only some of their models (opencode's Go plan, Antigravity's groups): shown, never said to be the harness's own limit */
  partial?: string[];
  usage: Record<string, BasicUsage>;
  local?: Record<string, LocalUsage>;
}

declare module './window' {
  interface AppState {
    /** the basic harnesses' plan usage, as main last read it (electron/harness/planUsage) */
    basicUsage: BasicUsagePayload;
  }
}
