// What a compaction row says: who started the compaction, how big the context was before and after, and how many compactions the row stands for.
import { formatTokens } from './format';
import type { CompactionFact } from '../../shared/contextSnapshot.mjs';

type RowItem = { id?: unknown; ids?: unknown; trigger?: unknown };

/** Adjacent compaction rows in one list are one row: the first's place and size before, the last's summary and size after. */
export function mergeCompactions<
  T extends { type?: unknown; id?: unknown; summary?: unknown; trigger?: unknown } & Record<string, unknown>,
>(items: T[]): T[] {
  const out: T[] = [];
  for (const item of items) {
    const prev = out.at(-1);
    if (item?.type !== 'contextCompaction' || prev?.type !== 'contextCompaction') {
      out.push(item);
      continue;
    }
    const triggers = [prev.trigger, item.trigger];
    const trigger = triggers.every((t) => t === 'manual') ? 'manual' : (triggers.find((t) => t && t !== 'manual') ?? null);
    const ids = Array.isArray(prev.ids) ? (prev.ids as unknown[]) : [prev.id];
    out[out.length - 1] = { ...prev, ...(item.summary ? { summary: item.summary } : {}), trigger, ids: [...ids, item.id] };
  }
  return out;
}

/** The sizes as the row shows them: "182k → 14k tokens", or what is known of them; null when nothing is. */
export function compactionSizes(before: number | null | undefined, after: number | null | undefined): string | null {
  if (before != null && after != null) return `${formatTokens(before)} → ${formatTokens(after)} tokens`;
  if (before != null) return `${formatTokens(before)} tokens before`;
  if (after != null) return `${formatTokens(after)} tokens after`;
  return null;
}

/**
 * The row's words from its item and what main kept of the compactions it stands for. A compaction main started on its own
 * says so; one the harness started says it was automatic; the user's own is plain.
 */
export function compactionRow(item: RowItem, facts: readonly CompactionFact[] | undefined) {
  const ids = Array.isArray(item.ids) ? (item.ids as string[]) : [String(item.id)];
  const found = ids.map((id) => facts?.find((f) => f.id === id || f.saved === id));
  const idle = found.some((f) => f?.auto);
  const label = idle ? 'Context compacted while idle' : item.trigger === 'manual' ? 'Context compacted' : 'Context automatically compacted';
  return {
    label: ids.length > 1 ? `${label} ${ids.length} times` : label,
    sizes: compactionSizes(found[0]?.before, found.at(-1)?.after),
  };
}
