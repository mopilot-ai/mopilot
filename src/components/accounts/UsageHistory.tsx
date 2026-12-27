// A small chart of how much of each plan window a login used over the last 7 or 30 days: the same for every agent, drawn from the readings main kept (session/harness/usageHistoryStore.ts). One strip per window, a bar per day at that day's peak, behind a quiet "Usage history" disclosure that is closed by default. Until there are enough readings there is nothing at all.
import { useState } from 'react';
import { dailyPeaks, hasEnough, seriesKey, type Reading } from '../../../shared/usageHistory.mjs';
import { windowMinutes } from '../../../shared/usagePace.mjs';
import { useUsageHistory } from '../../session/harness/usageHistoryStore';
import type { HarnessId, UsageWindow } from '../../harness/types';
import { withKeys } from '../../lib/listKeys';
import { dayWords } from '../../lib/costView';

const RANGES = [7, 30] as const;
/** At most this many windows get a strip. */
const MAX_STRIPS = 3;

/** The windows a login reports now, shortest first; `kept` says which of them the history holds readings of (a window with none takes no strip). */
export function historyWindows(windows: readonly Pick<UsageWindow, 'label'>[], kept: (label: string) => boolean = () => true): string[] {
  const labels = [...new Set(windows.map((w) => w.label))].filter(kept);
  return labels.sort((a, b) => (windowMinutes(a) ?? Infinity) - (windowMinutes(b) ?? Infinity)).slice(0, MAX_STRIPS);
}

export function UsageHistory({
  harness,
  account,
  windows,
  now = Date.now,
}: {
  harness: HarnessId;
  account: string;
  windows: readonly Pick<UsageWindow, 'label'>[];
  now?: () => number;
}) {
  const history = useUsageHistory();
  const [days, setDays] = useState<(typeof RANGES)[number]>(7);
  // a window the app has not kept readings of (one Claude adds tomorrow) takes no strip and costs the others nothing
  const kept = (label: string): Reading[] => history[seriesKey(harness, account, label)] ?? [];
  const labels = historyWindows(windows, (label) => kept(label).length > 0);
  const readings = labels.map((label): [string, Reading[]] => [label, kept(label)]);
  // nothing at all until there is enough to draw: a closed disclosure with nothing behind it would only ask for a click
  if (!labels.length || !hasEnough(readings.map(([, r]) => r))) return null;
  const at = now();
  return (
    <details className="usage-history" data-testid="usage-history">
      <summary>Usage history</summary>
      <div className="usage-history-range" role="group" aria-label="Range">
        {RANGES.map((r) => (
          <button key={r} type="button" aria-pressed={days === r} onClick={() => setDays(r)}>
            {r} days
          </button>
        ))}
      </div>
      {withKeys(readings, ([label]) => label).map(({ key, item: [label, list] }) => (
        <div key={key} className="usage-history-strip">
          <span className="usage-history-label">{label}</span>
          <div className="estimated-cost-days" role="list" aria-label={`${label} used per day`}>
            {dailyPeaks(list, days, at).map((d) => {
              const words = d.peak === null ? `${dayWords(d.day)}: no reading` : `${dayWords(d.day)}: ${d.peak}% at most`;
              return (
                <div key={d.day} className="estimated-cost-day" role="listitem" aria-label={words} title={words}>
                  {d.peak !== null && <div className="estimated-cost-day-fill" style={{ height: `${Math.max(4, d.peak)}%` }} />}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </details>
  );
}
