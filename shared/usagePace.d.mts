// Types for usagePace.mjs: how fast a plan window is being used against the time that has passed.
export const AHEAD_BY: number;
export const AHEAD_OF_PACE: string;
export function windowMinutes(label: string | null | undefined): number | null;
export function elapsedShare(w: { label?: string | null; resetsAt?: number | null }, now?: number): number | null;
export function paceOf(
  w: {
    label?: string | null;
    usedPercent: number | null;
    resetsAt?: number | null;
  },
  now?: number,
): { elapsed: number; ahead: boolean } | null;
