// The prompt-cache rules of an idle chat (shared/cacheIdle.mjs): the lifetime from the agent's own usage or the one place that names the fallbacks, and when a long chat's next message re-reads everything or main compacts it first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CACHE_TTL_MS,
  IDLE_COMPACT_LEAD_MS,
  IDLE_COMPACT_MIN_TOKENS,
  cacheExpiresAt,
  cacheLifetimeMs,
  coldCache,
  idleCompactDue,
  idleCompactEnabled,
  reportedCacheTtl,
} from '../shared/cacheIdle.mjs';

const HOUR = 3_600_000;
const FIVE = 300_000;
const big = IDLE_COMPACT_MIN_TOKENS + 1;
const snap = (over: Record<string, unknown> = {}) => ({ used: big, cache: { at: 1000, ttlMs: HOUR }, ...over });
const due = (over: Record<string, unknown> = {}) =>
  idleCompactDue({
    snapshot: snap(),
    now: 1000 + HOUR - IDLE_COMPACT_LEAD_MS,
    enabled: true,
    busy: false,
    held: false,
    typing: false,
    perUse: false,
    left: 0.5,
    done: null,
    ...over,
  } as any);

test('the lifetime is what the usage reports, else one hour on a subscription and five minutes on a key', () => {
  assert.equal(CACHE_TTL_MS.subscription, HOUR);
  assert.equal(CACHE_TTL_MS.apiKey, FIVE);
  assert.equal(reportedCacheTtl({ cache_creation: { ephemeral_1h_input_tokens: 10, ephemeral_5m_input_tokens: 0 } }), HOUR);
  assert.equal(reportedCacheTtl({ cache_creation: { ephemeral_5m_input_tokens: 10 } }), FIVE);
  // both in one request: the shorter runs out first
  assert.equal(reportedCacheTtl({ cache_creation: { ephemeral_1h_input_tokens: 10, ephemeral_5m_input_tokens: 4 } }), FIVE);
  for (const u of [
    null,
    undefined,
    {},
    { cache_creation: null },
    { cache_creation: { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 0 } },
  ])
    assert.equal(reportedCacheTtl(u), null);
  assert.equal(cacheLifetimeMs(FIVE, 'subscription'), FIVE);
  assert.equal(cacheLifetimeMs(null, 'subscription'), HOUR);
  assert.equal(cacheLifetimeMs(undefined, 'apiKey'), FIVE);
  assert.equal(cacheLifetimeMs(Number.NaN, 'apiKey'), FIVE);
  assert.equal(cacheLifetimeMs(0, 'subscription'), HOUR);
});

test('a cache runs out one lifetime after its last request, and only a known one does', () => {
  assert.equal(cacheExpiresAt({ at: 10, ttlMs: 5 }), 15);
  for (const c of [null, undefined, {}, { at: 10 }, { ttlMs: 5 }, { at: 0, ttlMs: 5 }, { at: 'x', ttlMs: 5 }])
    assert.equal(cacheExpiresAt(c as any), null);
});

test('the next message re-reads everything only for a big chat whose cache ran out', () => {
  assert.equal(coldCache(snap(), 1000 + HOUR), true);
  assert.equal(coldCache(snap(), 1000 + HOUR - 1), false);
  assert.equal(coldCache(snap({ used: IDLE_COMPACT_MIN_TOKENS }), 1000 + HOUR), false);
  assert.equal(coldCache(snap({ used: null }), 1000 + HOUR), false);
  assert.equal(coldCache(snap({ cache: null }), 1000 + HOUR), false);
  assert.equal(coldCache(null, 1), false);
  assert.equal(coldCache(undefined, 1), false);
});

test('main compacts only in the minute before the cache runs out, once, and never over anything that holds the chat', () => {
  assert.equal(due(), true);
  assert.equal(due({ now: 1000 + HOUR - IDLE_COMPACT_LEAD_MS - 1 }), false);
  assert.equal(due({ now: 1000 + HOUR }), false);
  assert.equal(due({ enabled: false }), false);
  assert.equal(due({ busy: true }), false);
  assert.equal(due({ held: true }), false);
  assert.equal(due({ typing: true }), false);
  // a chat billed per use is never compacted on its own
  assert.equal(due({ perUse: true }), false);
  // usage: under ten percent left stops it, unknown does not
  assert.equal(due({ left: 0.09 }), false);
  assert.equal(due({ left: 0.1 }), true);
  assert.equal(due({ left: null }), true);
  // the same idle period (the same last request) is compacted once
  assert.equal(due({ done: 1000 }), false);
  assert.equal(due({ done: 500 }), true);
  assert.equal(due({ snapshot: snap({ used: IDLE_COMPACT_MIN_TOKENS }) }), false);
  assert.equal(due({ snapshot: snap({ cache: null }) }), false);
  assert.equal(due({ snapshot: null }), false);
});

test('the setting is on only when turned on', () => {
  assert.equal(idleCompactEnabled({ compactIdleChats: true }), true);
  for (const p of [{ compactIdleChats: 'yes' }, {}, null, undefined]) assert.equal(idleCompactEnabled(p as any), false);
});

test('a chat with no snapshot, no known size or no cache is never due', () => {
  assert.equal(due({ snapshot: null }), false);
  assert.equal(due({ snapshot: snap({ used: undefined }) }), false);
  assert.equal(due({ snapshot: snap({ cache: null }) }), false);
});
