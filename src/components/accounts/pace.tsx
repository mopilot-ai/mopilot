// The pace mark of a plan window, the same on every meter: a thin tick where the share of the window's time that has passed
// falls on the bar, and "Ahead of pace" only when the use is clearly ahead of it. Nothing when the window's length is unknown.
import { AHEAD_OF_PACE, paceOf } from '../../../shared/usagePace.mjs';
import type { UsageWindow } from '../../harness/types';
import { usedNow } from '../../harness/usageWindows';

/** A window's pace now, null when its use or its length is not known. */
export function windowPace(w: Pick<UsageWindow, 'label' | 'usedPercent' | 'resetsAt'>, now = Date.now()) {
  return paceOf({ label: w.label, usedPercent: usedNow(w), resetsAt: w.resetsAt }, now);
}

/** The tick inside a bar. `side`: the bar fills with what is used ('used') or with what is left ('left'). */
export function PaceTick({ pace, side }: { pace: ReturnType<typeof windowPace>; side: 'used' | 'left' }) {
  if (!pace) return null;
  const at = side === 'used' ? pace.elapsed : 100 - pace.elapsed;
  return <b className="pace-tick" aria-hidden="true" style={{ left: `${at}%` }} />;
}

/** The short word beside a window that is clearly ahead, nothing otherwise. */
export function PaceWord({ pace }: { pace: ReturnType<typeof windowPace> }) {
  return pace?.ahead ? <span className="pace-word">{AHEAD_OF_PACE}</span> : null;
}
