// Estimated cost by chat and by project: the ledger's usage by chat, priced and added up for the two tables.
import type { LedgerChatInfo, LedgerUsageRow } from './native/ledger';

export type ChatUsageRow = LedgerUsageRow & { chat: string };
export type UsageSum = { key: string; harnesses: string[]; tokens: number; usd: number; requests: number; unpriced: number };

/** The rows added up under `keyOf`, the ones that used the most tokens first. */
export function sumBy(rows: ChatUsageRow[], keyOf: (chat: string) => string): UsageSum[] {
  const out = new Map<string, UsageSum>();
  for (const r of rows) {
    const key = keyOf(r.chat);
    const t = out.get(key) ?? { key, harnesses: [], tokens: 0, usd: 0, requests: 0, unpriced: 0 };
    if (!t.harnesses.includes(r.harness)) t.harnesses.push(r.harness);
    t.tokens += r.in + r.out + r.cacheRead + r.cacheWrite;
    t.requests += r.requests;
    if (r.usd === null) t.unpriced += r.requests;
    else t.usd += r.usd;
    out.set(key, t);
  }
  return [...out.values()].sort((a, b) => b.tokens - a.tokens || a.key.localeCompare(b.key));
}

/** The folder a chat's work counts for: a worktree's project, else where it ran, else what main read. */
export const folderOfChat = (worktreeOf: string | undefined, cwd: string | undefined, info: LedgerChatInfo | undefined): string =>
  worktreeOf || cwd || info?.folder || '';
