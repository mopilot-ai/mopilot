// Persists which exhausted subscription windows have already been offered paid access across reloads and windows.
import { noteIgnored } from '../lib/ignored';

export const LIMIT_OFFERS_KEY = 'mopilot.limitOffers';
/** Fallback retention when a CLI reports an exhausted window without a numeric reset timestamp. */
export const UNKNOWN_RESET_TTL_MS = 6 * 60 * 60_000;
export const MAX_OFFERED = 200;

export type LimitOfferStorage = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): LimitOfferStorage | null {
  try {
    const storage = typeof window !== 'undefined' ? window.localStorage : undefined;
    return storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function' ? storage : null;
  } catch (error) {
    noteIgnored('access storage for limit offers', error);
    return null;
  }
}

/** When an offer's suppression expires (ms): the latest reset time when all windows report one, else a bounded TTL. */
export function offerExpiry(windows: readonly { resetsAt?: number | null }[], now: number): number {
  let latestKnown = 0;
  let allKnown = windows.length > 0;
  for (const w of windows) {
    if (typeof w.resetsAt === 'number' && Number.isFinite(w.resetsAt) && w.resetsAt > 0) {
      latestKnown = Math.max(latestKnown, w.resetsAt * 1000);
    } else {
      allKnown = false;
    }
  }
  return allKnown ? latestKnown : Math.max(latestKnown, now + UNKNOWN_RESET_TTL_MS);
}

function prune(entries: Map<string, number>, now: number, maxEntries: number, keep?: string): Map<string, number> {
  const live = [...entries.entries()].filter(([, expiresAt]) => Number.isFinite(expiresAt) && expiresAt > now);
  if (live.length > maxEntries) {
    // Keep the newly recorded/observed id last so a shorter-lived window (e.g. 5h) is never self-evicted by weekly entries.
    live.sort((a, b) => Number(a[0] === keep) - Number(b[0] === keep) || a[1] - b[1]);
    live.splice(0, live.length - maxEntries);
  }
  return new Map(live);
}

function readStored(storage: LimitOfferStorage | null, now: number): Map<string, number> {
  const out = new Map<string, number>();
  if (!storage) return out;
  try {
    const raw = storage.getItem(LIMIT_OFFERS_KEY);
    if (!raw) return out;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > now) out.set(k, v);
    }
  } catch (error) {
    noteIgnored('read persisted limit offers', error);
  }
  return out;
}

export function createLimitOfferStore(opts?: { storage?: () => LimitOfferStorage | null; now?: () => number; maxEntries?: number }) {
  const getStorage = opts?.storage ?? defaultStorage;
  const now = opts?.now ?? Date.now;
  const maxEntries = opts?.maxEntries ?? MAX_OFFERED;
  let held = new Map<string, number>();

  const has = (id: string): boolean => {
    const t = now();
    held = prune(held, t, maxEntries);
    if (held.has(id)) return true;
    const stored = readStored(getStorage(), t);
    const expiresAt = stored.get(id);
    if (expiresAt === undefined) return false;
    held.set(id, expiresAt);
    held = prune(held, t, maxEntries, id);
    return true;
  };

  const mark = (id: string, expiresAt: number): void => {
    const t = now();
    if (!Number.isFinite(expiresAt) || expiresAt <= t) return;
    const storage = getStorage();
    const merged = readStored(storage, t);
    for (const [k, v] of held) {
      if (v > t) merged.set(k, Math.max(merged.get(k) ?? 0, v));
    }
    merged.set(id, Math.max(merged.get(id) ?? 0, expiresAt));
    held = prune(merged, t, maxEntries, id);
    if (!storage) return;
    try {
      storage.setItem(LIMIT_OFFERS_KEY, JSON.stringify(Object.fromEntries(held)));
    } catch (error) {
      noteIgnored('persist limit offers', error);
    }
  };

  return { has, mark };
}
