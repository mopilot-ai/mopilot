// Types for the prompt-cache rules of an idle chat (shared/cacheIdle.mjs).
export type CacheStamp = { at?: unknown; ttlMs?: unknown };
export type CacheSnapshot = { cache?: CacheStamp | null; used?: number | null };
export const CACHE_TTL_MS: Readonly<{ subscription: number; apiKey: number }>;
export const CODEX_CACHE_TTL_MS: number;
export const IDLE_COMPACT_MIN_TOKENS: number;
export const IDLE_COMPACT_LEAD_MS: number;
export const IDLE_COMPACT_MIN_LEFT: number;
export function reportedCacheTtl(usage: unknown): number | null;
export function cacheLifetimeMs(reported: number | null | undefined, billing: 'subscription' | 'apiKey'): number;
export function cacheExpiresAt(cache: CacheStamp | null | undefined): number | null;
export function coldCache(snapshot: CacheSnapshot | null | undefined, now: number): boolean;
export function idleCompactDue(o: {
  snapshot: CacheSnapshot | null | undefined;
  now: number;
  enabled: boolean;
  busy: boolean;
  held: boolean;
  typing: boolean;
  perUse: boolean;
  left: number | null;
  done: unknown;
}): boolean;
export function idleCompactEnabled(prefs: { compactIdleChats?: unknown } | null | undefined): boolean;
