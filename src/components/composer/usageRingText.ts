// What the composer's usage ring says beyond its arcs: a tooltip row for each plan window (the tightest first), the low window named beside the ring, and what to do once a window is out.
import type { HarnessId, UsageWindow } from '../../harness/types';
import { planWindowName, RESET_SINCE_READ, resetWhen, tightestWindow } from '../../harness/usageWindows';
import { limitLevel, windowUsed } from './ComposerPlanLimits';

/** At most this many windows in the tooltip; the popover lists them all. */
const TIP_WINDOWS = 3;

export type PlanTipRow = { name: string; used: string; level: 'ok' | 'warn' | 'full' | null; reset: string | null };

/** The tooltip's plan rows: the tightest window first, then the rest as reported, each with its share used and reset. */
export function planTipRows(harness: HarnessId, windows: readonly UsageWindow[]): PlanTipRow[] {
  const t = tightestWindow(windows);
  const ordered = t ? [t, ...windows.filter((w) => w !== t)] : [...windows];
  return ordered.slice(0, TIP_WINDOWS).map((w) => {
    const used = windowUsed(w);
    return {
      name: planWindowName(harness, w.label),
      used: used === null ? '—' : `${used}% used`,
      level: used === null ? null : limitLevel(used),
      reset: used === null ? RESET_SINCE_READ : resetWhen(w),
    };
  });
}

/** Beside the ring once the tightest window runs low or out ("Wk 92% used"), so a warning always carries its figure. */
export function ringAlert(window: UsageWindow | null, used: number | null): string | null {
  if (!window || used === null || limitLevel(used) === 'ok') return null;
  return `${window.label.replace(/^Weekly\b/, 'Wk')} ${used}% used`;
}

/**
 * What to do once a window is out: wait for the reset that lifts the last one ("5-hour limit reached · Resets in 1h
 * 5m · 3:40 PM"); a window whose reset is not known counts as lifting last.
 */
export function planOutHint(harness: HarnessId, windows: readonly UsageWindow[]): string | null {
  const lifts = (w: UsageWindow) => w.resetsAt ?? Number.POSITIVE_INFINITY;
  const out = windows.filter((w) => windowUsed(w) === 100).reduce<UsageWindow | null>((a, w) => (a && lifts(a) >= lifts(w) ? a : w), null);
  if (!out) return null;
  const reset = resetWhen(out);
  return `${planWindowName(harness, out.label)} reached${reset ? ` · ${reset}` : ''}`;
}
