// Quota windows for every harness: their short names, what is left of each, the tightest one, when one
// starts over and whether it still limits, and a Codex account's windows from its last reading. Pure; the meters that draw them are in components/accounts.
import type { AccountLimits } from '../lib/native';
import { USAGE_READ_FRESH_MS } from '../../shared/claudeRateLimit.mjs';
import type { HarnessId, UsageWindow } from './types';

/** What every surface says when there is no reading to show, for a login or a basic harness alike. */
export const NO_USAGE_TEXT = 'Usage not available';

/** A window's short name from its length: 45m, 5h, Weekly, 2d; "Limit" when the length is not known. */
export const windowLabel = (mins: number | null | undefined) =>
  !mins
    ? 'Limit'
    : mins < 60
      ? `${mins}m`
      : mins <= 300
        ? `${Math.round(mins / 60)}h`
        : mins >= 10000
          ? 'Weekly'
          : `${Math.round(mins / 1440)}d`;

/** What a harness calls its all-models weekly window; a harness missing here shows the plain label. */
const WEEKLY_NAME: Partial<Record<HarnessId, string>> = { claude: 'Weekly · All models' };

/** A plan window's name in the composer: "5-hour limit", the harness's own name for its weekly window, "Weekly · Sonnet". */
export function planWindowName(harness: string, label: string): string {
  if (label === '5h') return '5-hour limit';
  if (label === 'Weekly') return WEEKLY_NAME[harness as HarnessId] ?? label;
  return label.replace(/^Weekly /, 'Weekly · ');
}

/** How long until a unix time: "2d 3h", "4h 10m", "12m". */
export function until(sec: number) {
  const d = Math.max(0, sec - Date.now() / 1000);
  const days = Math.floor(d / 86400);
  const hours = Math.floor((d % 86400) / 3600);
  const mins = Math.floor((d % 3600) / 60);
  return days ? `${days}d ${hours}h` : hours ? `${hours}h ${mins}m` : `${mins}m`;
}

/** A reset (unix seconds) still ahead; one not known counts as ahead. */
export const resetAhead = (resetsAt: number | null | undefined) => !resetsAt || resetsAt * 1000 > Date.now();

/** A window that has run out and not started over yet. */
export const windowLimited = (w: { usedPercent: number; resetsAt?: number | null }) => w.usedPercent >= 100 && resetAhead(w.resetsAt);

/**
 * What a window has used now, or null when that is not known: one past its reset started over after the reading, and
 * whatever was used since is not in it, so it is never shown as full (#1582).
 */
export const usedNow = (w: { usedPercent: number; resetsAt?: number | null }): number | null =>
  resetAhead(w.resetsAt) ? w.usedPercent : null;

/** What a window shows where its percent left would be, once its reset passed since it was read. */
export const RESET_SINCE_READ = 'Reset since last read';

/** When a window starts over: "Resets in 2h 5m", "Resets Oct 9 at 12:29am", or null when not known or past. */
export function resetText(w: { resetsAt?: number | null; resetsText?: string | null }): string | null {
  if (!resetAhead(w.resetsAt)) return null;
  return w.resetsAt ? `Resets in ${until(w.resetsAt)}` : w.resetsText ? `Resets ${w.resetsText}` : null;
}

/**
 * When a window starts over, with its clock time: "Resets in 2h 10m · 3:40 PM" within a day, "Resets in 6d 23h · Thu
 * 9:00 AM" beyond (the weekday alone would read as today's right after a weekly reset); the provider's own words when
 * only those are known; null when not known or past.
 */
export function resetWhen(w: { resetsAt?: number | null; resetsText?: string | null }): string | null {
  if (!w.resetsAt) return resetText(w);
  if (!resetAhead(w.resetsAt)) return null;
  const at = new Date(w.resetsAt * 1000);
  const clock =
    w.resetsAt * 1000 - Date.now() < 86_400_000
      ? at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      : at.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  return `Resets in ${until(w.resetsAt)} · ${clock}`;
}

/**
 * The date a window starts over, as a menu row's meter shows it: "Resets 3:40 PM" today, "Resets tomorrow 9:00 AM",
 * "Resets Thu 9:00 AM" within the week, "Resets Dec 31" beyond (the weekday alone would read as today's right after
 * a weekly reset); the provider's own words when only those are known; null when not known or past.
 */
export function resetDate(w: { resetsAt?: number | null; resetsText?: string | null }, now = Date.now()): string | null {
  if (!w.resetsAt) return w.resetsText ? `Resets ${w.resetsText}` : null;
  const ms = w.resetsAt * 1000;
  if (ms <= now) return null;
  const at = new Date(ms);
  const time = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const day = (offset: number) => {
    const d = new Date(now);
    d.setDate(d.getDate() + offset);
    return d.toDateString();
  };
  if (at.toDateString() === day(0)) return `Resets ${time}`;
  if (at.toDateString() === day(1)) return `Resets tomorrow ${time}`;
  if (ms - now < 6 * 86_400_000) return `Resets ${at.toLocaleDateString([], { weekday: 'short' })} ${time}`;
  return `Resets ${at.toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
}

/** What a menu row's meter draws for the window its figure is about: the percent left (null when not known) and its reset date. */
export interface FigureMeter {
  left: number | null;
  reset: string | null;
}

/**
 * The meter for the window a row's figure is about; `outUntil` (unix seconds) is a quota notice's reset, which wins
 * over the window's own. Null when neither a figure nor a reset is known.
 */
export function figureMeter(w: UsageWindow | null, outUntil: number | null = null, now = Date.now()): FigureMeter | null {
  // what it has used now, as usedNow says it, on the same clock as the reset
  const used = w && (!w.resetsAt || w.resetsAt * 1000 > now) ? w.usedPercent : null;
  const left = outUntil ? 0 : used === null ? null : percentLeft(used);
  const reset = outUntil ? resetDate({ resetsAt: outUntil }, now) : w ? resetDate(w, now) : null;
  return left === null && reset === null ? null : { left, reset };
}

/** A reading older than this is shown with its age, and no longer prompts a move to paid use. */
export const USAGE_STALE_MS = USAGE_READ_FRESH_MS;

/** Whole percent left of a window, 0 to 100. */
export const percentLeft = (usedPercent: number) => Math.max(0, Math.min(100, 100 - Math.round(usedPercent)));

/** A Codex account's windows from its last reading, in the order Codex reports them (the shorter first). */
export function managedWindows(l: AccountLimits | null | undefined): UsageWindow[] {
  return [l?.primary, l?.secondary].flatMap((w) =>
    w ? [{ label: windowLabel(w.windowDurationMins), usedPercent: w.usedPercent, resetsAt: w.resetsAt ?? null }] : [],
  );
}

/** The window closest to running out, or null when there is none. */
export function tightestWindow(windows: readonly UsageWindow[]): UsageWindow | null {
  // a window whose figure is not known is never the tightest
  return windows.reduce<UsageWindow | null>((t, w) => ((usedNow(w) ?? -1) > (t ? (usedNow(t) ?? -1) : -2) ? w : t), null);
}

/** The exhausted window that keeps the account limited the longest (unknown reset counts as latest); null when none is exhausted. */
export function limitedWindow(windows: readonly UsageWindow[]): UsageWindow | null {
  const lifts = (w: UsageWindow) => w.resetsAt || Number.POSITIVE_INFINITY;
  return windows.filter(windowLimited).reduce<UsageWindow | null>((a, w) => (a && lifts(a) >= lifts(w) ? a : w), null);
}

/**
 * How a window is named after "x% left" or "Limit reached": "(5h)", "(weekly)", "(monthly)"; nothing for a window
 * with no real name. `compact`: drop a model-group prefix ("Gemini models · 5h" -> "(5h)") for narrow single-line slots.
 */
export function windowSuffix(w: UsageWindow | null, options?: { compact?: boolean }): string {
  if (!w) return '';
  const raw = options?.compact && w.label.includes(' · ') ? w.label.slice(w.label.lastIndexOf(' · ') + 3) : w.label;
  if (raw === 'Usage' || raw === 'Limit') return '';
  const name = raw
    .replace(/\s*·\s*Limit$/, '')
    .replace(/\bWeekly\b/g, 'weekly')
    .replace(/\bMonthly\b/g, 'monthly')
    .trim();
  return name ? ` (${name})` : '';
}

const UNIT: Record<string, string> = { m: 'minute', h: 'hour', d: 'day' };

/** A window's name in words: "5-hour limit", "Weekly limit", "Weekly Sonnet limit"; null for one with no real name. */
export function limitName(label: string): string | null {
  if (label === 'Usage' || label === 'Limit') return null;
  const span = /^(\d+)([mhd])$/.exec(label);
  return span ? `${span[1]}-${UNIT[span[2]]} limit` : `${label} limit`;
}

/**
 * A harness row's usage tooltip: every window, what it has left and when it resets, one per line ("5-hour limit: 36%
 * left · Resets in 2h 10m · 3:40 PM"), so the row's one figure can be read against the others. Null with no windows.
 */
export function usageTooltip(windows: readonly UsageWindow[]): string | null {
  if (!windows.length) return null;
  return windows
    .map((w) => {
      const now = usedNow(w);
      const left = now === null ? RESET_SINCE_READ : `${percentLeft(now)}% left`;
      return [`${limitName(w.label) ?? 'Usage'}: ${left}`, resetWhen(w)].filter(Boolean).join(' · ');
    })
    .join('\n');
}
