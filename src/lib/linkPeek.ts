// The hover card's reads for the window: one answer per link kept a few minutes, and a link that fails or cannot be read stays quiet.
import { native } from './native';
import type { LinkPeek } from './native/codePages';

/** Reads for one link already asked of main share one answer for this long (main keeps its own too). */
const KEEP_MS = 3 * 60_000;
const kept = new Map<string, { at: number; read: Promise<LinkPeek | null> }>();

/** The facts for `url`, or null when the account cannot read it or main cannot say. Never rejects. */
export function readPeek(url: string, now = Date.now()): Promise<LinkPeek | null> {
  const hit = kept.get(url);
  if (hit && now - hit.at < KEEP_MS) return hit.read;
  const read = (async () => {
    try {
      const r = await native.codePages.peek(url);
      return r.ok ? r.peek : null;
    } catch {
      return null;
    }
  })();
  kept.set(url, { at: now, read });
  // a read that said nothing is asked again next time: it may have been a sign-in or a blip
  void read.then((p) => {
    if (!p && kept.get(url)?.read === read) kept.delete(url);
  });
  return read;
}

export const resetPeekCache = () => kept.clear();

/** "3 of 4 checks passed", "1 failing", "2 running": one phrase for a card's check totals. */
export function checksWords(c: NonNullable<LinkPeek['checks']>): string {
  if (!c.total) return 'No checks';
  if (c.failed) return `${c.failed} failing`;
  if (c.running) return `${c.running} running`;
  return 'All checks passed';
}

/** A state in words: a closed issue says why when GitHub did. */
export function stateWords(p: LinkPeek): string {
  const base = p.state.charAt(0).toUpperCase() + p.state.slice(1);
  return p.reason && p.reason !== 'completed' && p.state === 'closed' ? `${base} · ${p.reason}` : base;
}
