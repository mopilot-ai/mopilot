// The usage ring's reading (usage.glance, #6224): the plan windows of the agent and login a chat spends, the figure the ring shows (the most used window still in its period), and the paced reader that keeps it current. A computer without the method has no ring.
import { bad, capabilities, rec, str, type Owned } from './client';
import type { RingWindow } from './lastKnown';
import { parseWindow, type UsageWindow } from './usage';
import { USAGE_READ_FRESH_MS } from '../../../shared/claudeRateLimit.mjs';

export type UsageGlance = {
  harness: string;
  label: string;
  account: string;
  /** the machine the chat runs on; null for the Mac itself */
  computer: string | null;
  windows: UsageWindow[];
};
/** A chat's own plan, or a new chat's on `harness` and `model`; neither asks for the Mac's first agent. */
export type GlanceTarget = { chatId?: string; harness?: string; model?: string };

/** How long after a read an open screen reads again. */
export const GLANCE_EVERY_MS = 60_000;
/** A chat's header shows the ring from this used share on: below it there is nothing to act on. */
export const RING_FROM_USED = 70;
/** The used shares from which a figure is near its limit, then at it. */
export const RING_WARN_USED = 75;
export const RING_FULL_USED = 90;

export function parseGlance(raw: unknown): UsageGlance | null {
  const r = rec(raw);
  if (!r) return bad('the usage ring');
  if (r.glance === null) return null;
  const g = rec(r.glance);
  if (!g || !str(g.harness) || !str(g.label) || !str(g.account) || !Array.isArray(g.windows)) return bad('the usage ring');
  return {
    harness: g.harness as string,
    label: g.label as string,
    account: g.account as string,
    computer: str(g.computer),
    windows: g.windows.map(parseWindow),
  };
}

/** The glance, null where the computer has nothing to show; undefined where it does not offer the method at all. */
export async function loadGlance(request: Owned, target: GlanceTarget): Promise<UsageGlance | null | undefined> {
  const handshake = await capabilities(request).catch(() => null);
  if (!handshake?.methods?.has('usage.glance')) return undefined;
  return parseGlance(await request('usage.glance', { ...target }));
}

/** What the ring reads of a plan window: a remembered window carries no more. */
export type RingLevel = 'plain' | 'warn' | 'full';
export const ringLevel = (used: number): RingLevel => (used >= RING_FULL_USED ? 'full' : used >= RING_WARN_USED ? 'warn' : 'plain');
export type RingFigure = { used: number; level: RingLevel; stale: boolean };

/** The used share of a window that is still in its period; null once its reset passed, since the figure is from before it. */
export const usedNow = (w: RingWindow, now: number): number | null =>
  w.resetsAt !== null && w.resetsAt * 1000 <= now ? null : Math.min(100, Math.max(0, Math.round(w.usedPercent)));

export const isOld = (w: RingWindow, now: number) => w.stale || !w.at || now - w.at > USAGE_READ_FRESH_MS;

/** What the ring says: the most used window still in its period. Nothing when no window has a figure that still holds. */
export function ringFigure(glance: { windows: RingWindow[] } | null, now: number): RingFigure | null {
  let top: { used: number; window: RingWindow } | null = null;
  for (const window of glance?.windows ?? []) {
    const used = usedNow(window, now);
    if (used !== null && (!top || used > top.used)) top = { used, window };
  }
  return top && { used: top.used, level: ringLevel(top.used), stale: isOld(top.window, now) };
}

/**
 * Reads the glance now and then GLANCE_EVERY_MS after each answer, so never two at once. A failed read publishes
 * nothing to show: the last figure may be another login's by now. A computer without the method is not asked again on
 * this connection (a new one binds a new request). Disposing it publishes nothing more.
 */
export function glanceReader(request: Owned, target: GlanceTarget, publish: (glance: UsageGlance | null) => void) {
  let live = true;
  let next: ReturnType<typeof setTimeout> | null = null;
  const read = async () => {
    const glance = await loadGlance(request, target).catch(() => null);
    if (!live) return;
    publish(glance ?? null);
    if (glance !== undefined) next = setTimeout(() => void read(), GLANCE_EVERY_MS);
  };
  void read();
  return () => {
    live = false;
    if (next) clearTimeout(next);
  };
}
