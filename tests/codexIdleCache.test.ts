// The prompt cache stamp a Codex chat's requests leave in its context snapshot (electron/context/contextService.cjs): a chat left six hours with a long context reads cold, a reopened chat's repeated reading does not reset it, and nothing compacts it by itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { coldCache, CODEX_CACHE_TTL_MS } from '../shared/cacheIdle.mjs';

const require = createRequire(import.meta.url);
const { ContextService, ownerKey } = require('../electron/context/contextService.cjs');

const HOUR = 3_600_000;
const owner = ownerKey('t1', 'codex', 't1');

function service(map = new Map<string, any>()) {
  const clock = { now: 1_000 };
  const svc = new ContextService({
    store: { get: (o: string) => map.get(o) ?? null, put: (s: any) => map.set(s.owner, s), loaded: () => map },
    publish: () => undefined,
    chatOf: (id: string) => id,
    readers: {},
    now: () => clock.now,
  });
  const start = (turn: string) => svc.codexMessage({ method: 'turn/started', params: { threadId: 't1', turn: { id: turn } } });
  const usage = (turnId: string, total: number) =>
    svc.codexMessage({
      method: 'thread/tokenUsage/updated',
      params: {
        threadId: 't1',
        turnId,
        tokenUsage: {
          total: { totalTokens: total, inputTokens: total, cachedInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 },
          last: { totalTokens: 200_000, inputTokens: 200_000, cachedInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 },
          modelContextWindow: 400_000,
        },
      },
    });
  return { svc, map, clock, start, usage };
}

test('a long Codex chat reads cold six hours after its last request, not before', () => {
  const s = service();
  s.start('a');
  s.usage('a', 200_000);
  const snapshot = s.svc.get(owner);
  assert.deepEqual(snapshot.cache, { at: 1_000, ttlMs: CODEX_CACHE_TTL_MS });
  assert.equal(coldCache(snapshot, 1_000 + 6 * HOUR - 1), false);
  assert.equal(coldCache(snapshot, 1_000 + 6 * HOUR), true);
  s.map.set('unreadable', { owner: 'unreadable', cache: { at: 1 } });
  assert.deepEqual([...s.svc.cached()], [], 'idle compaction sees no Codex chat, nor one whose owner cannot be read');
  s.map.delete('unreadable');
  const claude = ownerKey('c1', 'claude', 'u1');
  s.map.set(claude, { owner: claude, cache: { at: 1 } });
  assert.deepEqual(
    [...s.svc.cached()].map((c: any) => [c.chatId, c.nativeId, c.at]),
    [['c1', 'u1', 1]],
  );
  s.map.delete(claude);
  s.clock.now += HOUR;
  s.usage('a', 400_000);
  assert.equal(s.svc.get(owner).cache.at, 1_000 + HOUR, 'a later request starts the wait again');
});

test('a reading repeated on reopening, or of a turn that did not begin here, leaves the stamp alone', () => {
  const s = service();
  s.start('a');
  s.usage('a', 200_000);
  s.clock.now += 7 * HOUR;
  s.usage('a', 200_000);
  assert.equal(s.svc.get(owner).cache.at, 1_000, 'the same total is no new request');
  const restarted = service(s.map);
  restarted.clock.now = 9 * HOUR;
  restarted.usage('a', 500_000);
  assert.equal(restarted.svc.get(owner).cache.at, 1_000);
  const fresh = service();
  fresh.usage('old', 200_000);
  assert.equal(fresh.svc.get(owner).cache, undefined);
});
