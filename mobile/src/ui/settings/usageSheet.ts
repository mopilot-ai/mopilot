// What the usage ring's sheet lists (#6224): each window of the selected chat or new chat's plan, as "93% used · resets 3:00 PM" with the share left beside it. Plain data.
import type { UsageWindow } from '../../remote/usage';
import { isOld, ringLevel, usedNow, type RingLevel } from '../../remote/usageGlance';
import { text } from './settingsAdapters';

export type SheetWindow = {
  key: string;
  label: string;
  /** the used share, 0 to 100; null once the window's reset passed since it was read */
  used: number | null;
  level: RingLevel;
  value: string;
  left: string | null;
};

const DAY = 24 * 60 * 60_000;

/** A time ahead (ms) as a clock says it: "3:00 PM" within a day, "Mon 2:00 AM" beyond. */
export function clockWords(ms: number, now: number): string {
  const time = { hour: 'numeric', minute: '2-digit' } as const;
  return ms - now < DAY ? new Date(ms).toLocaleTimeString([], time) : new Date(ms).toLocaleString([], { weekday: 'short', ...time });
}

/** "resets 3:00 PM" within a day, "resets Mon 2:00 AM" beyond, the provider's own words where only those are known. */
export function resetClock(w: Pick<UsageWindow, 'resetsAt' | 'resetsText'>, now: number): string | null {
  if (w.resetsAt === null) return w.resetsText ? text('ring.resets', { at: w.resetsText }) : null;
  const ms = w.resetsAt * 1000;
  if (ms <= now) return null;
  return text('ring.resets', { at: clockWords(ms, now) });
}

export function sheetWindow(w: UsageWindow, now: number): SheetWindow {
  const used = usedNow(w, now);
  const base = { key: w.label, label: w.label, used };
  // a figure from before its own reset is not a figure
  if (used === null) return { ...base, level: 'plain', value: text('usage.refreshNeeded'), left: null };
  const value = [text('ring.used', { n: used }), resetClock(w, now), isOld(w, now) ? text('usage.lastKnown') : null]
    .filter(Boolean)
    .join(' · ');
  return { ...base, level: ringLevel(used), value, left: text('usage.left', { n: 100 - used }) };
}
