// When a chat's prompt cache (Claude Code's, Codex's) runs out while it sits idle, and what that costs the next message: the one place that names the cache lifetime, and the rules the composer's notice and main's idle compaction share.

/** How long Anthropic keeps a prompt cached after its last request, by how the chat is paid for when the agent does not say. */
export const CACHE_TTL_MS = Object.freeze({ subscription: 3_600_000, apiKey: 300_000 });
/** How long a Codex chat is left before it counts as cold. Codex reports no lifetime; past six hours the next request reads nearly all of it again. */
export const CODEX_CACHE_TTL_MS = 6 * 3_600_000;
/** A chat with more context than this costs enough to read again that an idle one is worth compacting (tokens). */
export const IDLE_COMPACT_MIN_TOKENS = 150_000;
/** Main compacts an idle chat this long before its cache runs out (ms). */
export const IDLE_COMPACT_LEAD_MS = 60_000;
/** Below this fraction of the account's usage left, main never spends any on a compaction nobody asked for. */
export const IDLE_COMPACT_MIN_LEFT = 0.1;

const ttlOf = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

/**
 * The cache lifetime a request's usage reports, or null when it does not: the API names the minutes it wrote cache for
 * (`cache_creation.ephemeral_1h_input_tokens`, `ephemeral_5m_input_tokens`). Both in one request: the shorter one runs out first.
 * @param {unknown} usage a message's `usage`
 * @returns {number | null}
 */
export function reportedCacheTtl(usage) {
  const c = /** @type {any} */ (usage)?.cache_creation;
  if (!c || typeof c !== 'object') return null;
  const hour = Number(c.ephemeral_1h_input_tokens) > 0;
  const five = Number(c.ephemeral_5m_input_tokens) > 0;
  if (five) return 300_000;
  return hour ? 3_600_000 : null;
}

/**
 * The lifetime to count with: what the agent reported, else the one for how the chat is paid for.
 * @param {number | null | undefined} reported
 * @param {'subscription' | 'apiKey'} billing
 */
export const cacheLifetimeMs = (reported, billing) => ttlOf(reported) ?? CACHE_TTL_MS[billing === 'apiKey' ? 'apiKey' : 'subscription'];

/**
 * When the chat's cache runs out, from its snapshot's `cache` ({ at, ttlMs }), or null when none is known.
 * @param {{ at?: unknown, ttlMs?: unknown } | null | undefined} cache
 */
export function cacheExpiresAt(cache) {
  const at = ttlOf(cache?.at);
  const ttl = ttlOf(cache?.ttlMs);
  return at === null || ttl === null ? null : at + ttl;
}

/**
 * Whether the next message re-reads the whole context uncached: a chat over the size where that matters,
 * whose cache ran out since its last request.
 * @param {{ cache?: { at?: unknown, ttlMs?: unknown } | null, used?: number | null } | null | undefined} snapshot
 * @param {number} now
 */
export function coldCache(snapshot, now) {
  const end = cacheExpiresAt(snapshot?.cache);
  return end !== null && now >= end && (snapshot?.used ?? 0) > IDLE_COMPACT_MIN_TOKENS;
}

/**
 * Whether main should compact a chat now, as a pure answer over everything it may not interrupt. `period` is the
 * cache stamp the chat was last compacted for: one idle period is compacted once.
 * @param {{ snapshot: { cache?: { at?: unknown, ttlMs?: unknown } | null, used?: number | null } | null | undefined,
 *   now: number, enabled: boolean, busy: boolean, held: boolean, typing: boolean, perUse: boolean, left: number | null, done: unknown }} o
 *   `busy`: a turn, queued message, background task, question or goal is active; `held`: the chat may not be touched
 *   (compacting already, or a switch pending); `perUse`: the chat is billed per use (an API key, credits, a routed provider),
 *   which the setting never spends; `left`: the fraction of its account's usage left, null when unknown
 */
export function idleCompactDue(o) {
  if (!o.enabled || o.busy || o.held || o.typing || o.perUse) return false;
  if (o.left !== null && o.left < IDLE_COMPACT_MIN_LEFT) return false;
  const cache = o.snapshot?.cache;
  const end = cacheExpiresAt(cache);
  if (end === null || (o.snapshot?.used ?? 0) <= IDLE_COMPACT_MIN_TOKENS) return false;
  if (o.done === /** @type {{ at?: unknown }} */ (cache).at) return false;
  return o.now >= end - IDLE_COMPACT_LEAD_MS && o.now < end;
}

/** Whether the setting is on (Settings → Claude Code): off unless turned on, since it spends usage while the user is away. */
export const idleCompactEnabled = (prefs) => /** @type {any} */ (prefs)?.compactIdleChats === true;
