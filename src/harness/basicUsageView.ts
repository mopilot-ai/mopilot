// What a basic harness's plan usage says on every surface: whether MoPilot can read it, the windows its meters draw, the
// short figure its picker row shows, and the line under the meters when they can't say it all. Pure; docs/acp-usage.md.
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import type { BasicUsage, BasicUsagePayload, UsageWindow } from './types';
import type { LocalUsage } from '../../shared/model/basicUsage';
import { contextTokens } from '../lib/contextFormat';
import {
  figureMeter,
  type FigureMeter,
  limitedWindow,
  NO_USAGE_TEXT,
  percentLeft,
  tightestWindow,
  until,
  USAGE_STALE_MS,
  usedNow,
  windowLimited,
  windowSuffix,
} from './usageWindows';

export interface BasicUsageView {
  /** MoPilot reads this harness's plan limits */
  readable: boolean;
  /** the windows its meters draw: those of its last good reading */
  windows: UsageWindow[];
  /** they meter only some of its models, so they never say the harness itself is low or out */
  partial: boolean;
  /** its plan's name, and when its windows were read (ms; null when not known) */
  plan: string | null;
  at: number | null;
  /** its picker row's figure: "62% left (5h)", "Out (5h) · resets in 2h 5m"; null when there is none to show */
  short: string | null;
  /** the same figure for its profile menu row: no model-group prefix, and no reset (the row's meter dates it); null when there is none */
  shortcut: string | null;
  /** the meter under its menu row for the window the figure is about, with that window's reset date; null without a figure */
  meter: FigureMeter | null;
  /** the line under its meters when they don't say it all (no reading yet, nothing to meter, a failed or old read, a limit hit); null when they do */
  status: { text: string; tone: 'ok' | 'warn' | 'err' } | null;
  /** the quiet line the usage row shows beside the meters or in their place, the same for every harness; null when the meters say it all */
  note: { text: string; tone: 'ok' | 'warn' | 'err' } | null;
  /** the line for what it counted on this computer; null when it counted nothing or can't say */
  local: string | null;
}

/** How long ago a reading was: "5m", "2h 3m", "1d 4h". */
function ago(at: number, now: number) {
  const mins = Math.max(0, Math.floor((now - at) / 60_000));
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  return days ? `${days}d ${hours}h` : hours ? `${hours}h ${mins % 60}m` : `${mins}m`;
}

/** The reset its quota notice named, while still ahead (unix seconds). */
const noticeUntil = (u: BasicUsage | undefined, now: number) =>
  u?.limitedUntil && u.limitedUntil > now ? Math.floor(u.limitedUntil / 1000) : null;

/** A count older than this says how old it is. */
const LOCAL_STALE_MS = 2 * 3_600_000;

/** "Last 30 days · 1.2M tokens · $3.10 reported". */
function localLine(l: LocalUsage | undefined, now: number) {
  if (!l?.tokens) return null;
  const cost = l.costUsd === null ? '' : ` · $${l.costUsd.toFixed(2)} reported`;
  const old = now - l.at > LOCAL_STALE_MS ? ` · as of ${ago(l.at, now)} ago` : '';
  return `Last ${l.days} days · ${contextTokens(l.tokens)} tokens${cost}${old}`;
}

/** The exhausted window a quota notice describes: the one whose reset is the notice's (within two minutes), never a guess. */
const noticeWindow = (windows: readonly UsageWindow[], notice: number) =>
  windows.find((w) => windowLimited(w) && w.resetsAt != null && Math.abs(w.resetsAt - notice) <= 120) ?? null;

function shortOf(out: number | null, outWindow: UsageWindow | null, used: number | null, tight: UsageWindow | null, compact: boolean) {
  if (out !== null) {
    const suffix = windowSuffix(outWindow, { compact });
    // the menu row's compact figure leaves the reset to the meter under it, which dates it
    return out && !compact ? `Out${suffix} · resets in ${until(out)}` : `Out of usage${suffix}`;
  }
  return used !== null ? `${percentLeft(used)}% left${windowSuffix(tight, { compact })}` : null;
}

/** Harness `id`'s plan usage, as `payload` holds it at `now`. */
export function basicUsageView(id: string, payload: BasicUsagePayload, now = Date.now()): BasicUsageView {
  const readable = payload.readable.includes(id);
  const u = payload.usage[id];
  const notice = noticeUntil(u, now);
  const windows = u && u.fetchState !== 'unavailable' ? u.windows : [];
  const tight = tightestWindow(windows);
  const used = tight ? usedNow(tight) : null;
  const lim = limitedWindow(windows);
  const out = notice ?? (lim ? (lim.resetsAt ?? 0) : null);
  const outWindow = notice === null ? lim : noticeWindow(windows, notice);
  const short = shortOf(out, outWindow, used, tight, false);
  const shortcut = shortOf(out, outWindow, used, tight, true);
  const status = statusOf(readable, u, notice, now);
  return {
    readable,
    windows,
    partial: payload.partial?.includes(id) ?? false,
    plan: u?.plan ?? null,
    at: windows.length ? u?.at || null : null,
    short,
    shortcut,
    // the figure's window: the one that ran out (or the notice's reset), else the tightest
    meter: shortcut === null ? null : out !== null ? figureMeter(outWindow, notice, now) : figureMeter(tight, null, now),
    status,
    // a quota notice speaks for itself, whatever the last read found
    note: noteOf(status, notice ? undefined : u?.fetchState, windows.length > 0),
    local: localLine(payload.local?.[id], now),
  };
}

/** Nothing known reads "Usage not available", with the reason when there is one; never a zero. */
function noteOf(status: BasicUsageView['status'], fetched: BasicUsage['fetchState'], metered: boolean): BasicUsageView['note'] {
  if (!status) return metered ? null : { text: NO_USAGE_TEXT, tone: 'ok' };
  return fetched === 'unavailable' ? { ...status, text: `${NO_USAGE_TEXT} · ${status.text}` } : status;
}

function statusOf(readable: boolean, u: BasicUsage | undefined, notice: number | null, now: number): BasicUsageView['status'] {
  if (notice) return { text: `Out of usage · resets in ${until(notice)}`, tone: 'warn' };
  if (!readable && !u?.fetchState) return null;
  if (!u?.fetchState) return { text: 'Reading plan limits…', tone: 'ok' };
  if (u.fetchState === 'unavailable') return { text: u.fetchError || 'No plan limits to show', tone: 'ok' };
  if (u.fetchState === 'error')
    return u.windows.length
      ? {
          text: `Couldn't refresh (${u.fetchError || 'the request failed'}) · as of ${ago(u.at, now)} ago`,
          tone: 'warn',
        }
      : { text: u.fetchError || "Couldn't read its plan limits", tone: 'warn' };
  return now - u.at > USAGE_STALE_MS ? { text: `As of ${ago(u.at, now)} ago`, tone: 'warn' } : null;
}
