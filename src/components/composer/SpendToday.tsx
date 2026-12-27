// What a harness that bills per use (an API key, an agent with no plan) spent today, from the request ledger's own cost data, in the composer's usage panel. It is an estimate at list price, and says so. The panel never grows once it is open: the line is read when the ring is hovered or focused (or the panel asked for), kept for a minute, and shown with the panel or not at all.
import { noteIgnored } from '../../lib/ignored';
import { pluralize } from '../../lib/format';
import { dayStem, spendToday, usdText, type SpendSource, type SpendToday as Spend } from '../../lib/costView';
import { native } from '../../lib/native';
import type { LedgerUsageRow } from '../../lib/native/ledger';
import { ownPrices, withOwnPrices } from '../../lib/modelPrices';
import { get } from '../../store/core';

/** How long a reading is kept before the ring asks again. */
const KEEP_MS = 60_000;

/** Each harness's reading: its spend today, or `null` when it made no request that counts today. */
const kept = new Map<string, { at: number; rows: LedgerUsageRow[] }>();
const asking = new Map<string, Promise<void>>();
const keyOf = (s: SpendSource) => `${s.harness}:${s.noPlan}`;

/** The reading kept for a harness, if it is still fresh. `undefined`: none yet. */
export function peekSpend(source: SpendSource, now = Date.now()): { spend: Spend | null } | undefined {
  const hit = kept.get(keyOf(source));
  if (!hit || now - hit.at >= KEEP_MS) return undefined;
  // priced when it is shown, so a price set meanwhile counts
  const rows = withOwnPrices(hit.rows, ownPrices(get().prefs?.modelPrices));
  const spend = spendToday(rows, source.harness, now, source.noPlan);
  return { spend: spend && { ...spend, own: rows.some((r) => r.own && r.harness === source.harness) } };
}

/** Reads today's spend of a harness unless a fresh reading is kept or one is on its way; a failure is recorded and shows no line. */
export function warmSpend(source: SpendSource, now = Date.now()): Promise<void> {
  const key = keyOf(source);
  if (peekSpend(source, now) || asking.has(key)) return asking.get(key) ?? Promise.resolve();
  const day = dayStem(now);
  const read = Promise.resolve()
    .then(() => native.ledger.summary({ from: day, to: day }))
    .then((summary) => void kept.set(key, { at: now, rows: summary.rows }))
    .catch((e: unknown) => noteIgnored("read today's spend", e))
    .finally(() => void asking.delete(key));
  asking.set(key, read);
  return read;
}

/** Test seam: nothing kept. */
export function forgetSpend() {
  kept.clear();
  asking.clear();
}

export function SpendToday({ read }: { read: Spend }) {
  // every request was unpriced: no figure to give
  const priced = read.requests > read.unpriced;
  return (
    <section className="ctx-limits" aria-label="Spent today">
      <div className="ctx-limits-head">
        <span className="ctx-title">Spent today</span>
        <span className="usage-limit-value" data-testid="spend-today">
          {priced ? usdText(read.usd) : '—'}
        </span>
      </div>
      <span className="ctx-sub">Estimate at {read.own ? 'list and your prices' : 'list price'}, from this computer's requests.</span>
      {read.unpriced > 0 && (
        <span className="ctx-sub">Not counted: {pluralize(read.unpriced, 'request')} to a model with no list price.</span>
      )}
    </section>
  );
}
