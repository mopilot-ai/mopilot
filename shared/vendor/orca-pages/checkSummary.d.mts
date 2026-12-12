// Types of checkSummary.mjs.
export type CheckOutcome = 'passed' | 'failed' | 'pending' | 'neutral';
export type CheckInput = { status?: string | null; conclusion?: string | null };
export type CheckState = 'success' | 'failure' | 'pending' | 'neutral' | 'none';
export type CheckSummary = {
  state: CheckState;
  total: number;
  passed: number;
  failed: number;
  pending: number;
  neutral: number;
};
export function classifyCheckOutcome(check: CheckInput): CheckOutcome;
export function resolveCheckState(counts: { total: number; passed: number; failed: number; pending: number }): CheckState;
export function summarizeChecks(checks: readonly CheckInput[]): CheckSummary;
