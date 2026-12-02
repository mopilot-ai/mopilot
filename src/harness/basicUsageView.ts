// What a basic harness's plan usage says on every surface: whether MoPilot can read it, the windows its meters draw, the
// short figure its picker row shows, and the line under the meters when they can't say it all. Pure; docs/acp-usage.md.
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import type { BasicUsage, BasicUsagePayload, UsageWindow } from './types';
import { percentLeft, resetAhead, tightestWindow, until, USAGE_STALE_MS, usedNow } from './usageWindows';

export interface BasicUsageView {
  /** MoPilot reads this harness's plan limits */
  readable: boolean;
  /** the windows its meters draw: those of its last good reading */
  windows: UsageWindow[];
  /** its picker row's figure: "62% left", "Out · resets in 2h 5m"; null when there is none to show */
  short: string | null;
  /** the line under its meters when they don't say it all (no reading yet, nothing to meter, a failed or old read, a limit hit); null when they do */
  status: { text: string; tone: 'ok' | 'warn' | 'err' } | null;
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

/** Harness `id`'s plan usage, as `payload` holds it at `now`. */
export function basicUsageView(id: string, payload: BasicUsagePayload, now = Date.now()): BasicUsageView {
  const readable = payload.readable.includes(id);
  const u = payload.usage[id];
  const notice = noticeUntil(u, now);
  const windows = u && u.fetchState !== 'unavailable' ? u.windows : [];
  const tight = tightestWindow(windows);
  const used = tight ? usedNow(tight) : null;
  const out = notice ?? (tight && used !== null && used >= 100 && resetAhead(tight.resetsAt) ? (tight.resetsAt ?? 0) : null);
  const short =
    out !== null ? (out ? `Out · resets in ${until(out)}` : 'Out of usage') : used !== null ? `${percentLeft(used)}% left` : null;
  return { readable, windows, short, status: statusOf(readable, u, notice, now) };
}

function statusOf(readable: boolean, u: BasicUsage | undefined, notice: number | null, now: number): BasicUsageView['status'] {
  if (notice) return { text: `Out of usage · resets in ${until(notice)}`, tone: 'warn' };
  if (!readable && !u?.fetchState) return null;
  if (!u?.fetchState) return { text: 'Reading plan limits…', tone: 'ok' };
  if (u.fetchState === 'unavailable') return { text: u.fetchError || 'No plan limits to show', tone: 'ok' };
  if (u.fetchState === 'error')
    return u.windows.length
      ? { text: `Couldn't refresh (${u.fetchError || 'the request failed'}) · as of ${ago(u.at, now)} ago`, tone: 'warn' }
      : { text: u.fetchError || "Couldn't read its plan limits", tone: 'warn' };
  return now - u.at > USAGE_STALE_MS ? { text: `As of ${ago(u.at, now)} ago`, tone: 'warn' } : null;
}
