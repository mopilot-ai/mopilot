// Pace of a plan window: how much of the window's time has passed, set against how much of it is used. Pure, so the Mac app and the phone read a window the same way.

/** The share of the window that must be used beyond the share of time that has passed before it counts as clearly ahead. */
export const AHEAD_BY = 10;

/**
 * A window's length in minutes from its short name (45m, 5h, 2d, Weekly), or null when the name says none ("Limit", "Usage").
 * @param {string | null | undefined} label
 * @returns {number | null}
 */
export function windowMinutes(label) {
  const text = String(label ?? '').trim();
  const unit = /^(\d+)\s*(m|h|d)$/.exec(text);
  if (unit) return Number(unit[1]) * { m: 1, h: 60, d: 1440 }[/** @type {'m' | 'h' | 'd'} */ (unit[2])];
  return /^Weekly\b/.test(text) ? 7 * 1440 : null;
}

/**
 * The share of a window's time that has passed (0 to 100), or null when that is not known: no length, no reset time, a
 * reset already past or further away than the window is long.
 * @param {{ label?: string | null, resetsAt?: number | null }} w resetsAt in unix seconds
 * @param {number} [now] ms
 * @returns {number | null}
 */
export function elapsedShare(w, now = Date.now()) {
  const mins = windowMinutes(w.label);
  if (!mins || !w.resetsAt) return null;
  const left = w.resetsAt * 1000 - now;
  const length = mins * 60_000;
  if (left <= 0 || left > length) return null;
  return Math.round(((length - left) / length) * 100);
}

/**
 * The pace of a window: the share of time passed (where its tick goes) and whether the use is clearly ahead of it.
 * Null when the window's length or reset is unknown, or its use is not known.
 * @param {{ label?: string | null, usedPercent: number | null, resetsAt?: number | null }} w
 * @param {number} [now] ms
 * @returns {{ elapsed: number, ahead: boolean } | null}
 */
export function paceOf(w, now = Date.now()) {
  const elapsed = elapsedShare(w, now);
  if (elapsed === null || w.usedPercent === null || !Number.isFinite(w.usedPercent)) return null;
  return {
    elapsed,
    ahead: w.usedPercent < 100 && w.usedPercent - elapsed >= AHEAD_BY,
  };
}

/** What a window ahead of its pace says. */
export const AHEAD_OF_PACE = 'Ahead of pace';
