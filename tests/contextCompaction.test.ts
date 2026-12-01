// An ACP compaction whose harness kept the old context total in its usage_update (electron/context/contextService.cjs): the context is
// unknown until the next reading, never the old total.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ContextService, ownerKey } = require('../electron/context/contextService.cjs');

test('a compaction that kept the old total is no reading: the context is unknown until the next one', () => {
  const map = new Map<string, any>();
  let now = 100;
  const svc = new ContextService({
    store: { get: (o: string) => map.get(o) ?? null, put: (s: any) => map.set(s.owner, s) },
    publish: () => undefined,
    chatOf: (id: string) => `chat-${id}`,
    readers: {},
    now: () => ++now,
  });
  const key = 'acp:antigravity:k1';
  const owner = ownerKey(`chat-${key}`, 'acp:antigravity', key);
  svc.acpEvent({ key, kind: 'session', fresh: true });
  svc.acpEvent({ key, kind: 'turnStart', user: { content: [] } });
  svc.acpEvent({ key, kind: 'update', turnId: 'p1', update: { sessionUpdate: 'usage_update', used: 640_000, size: 1_048_576 } });
  assert.equal(svc.get(owner).used, 640_000);
  svc.acpEvent({ key, kind: 'turnEnd', turnId: 'p1', compacted: true });
  assert.equal(svc.get(owner).used, null);
  svc.acpEvent({ key, kind: 'turnStart', user: { content: [] } });
  svc.acpEvent({ key, kind: 'update', turnId: 'p2', update: { sessionUpdate: 'usage_update', used: 20_000, size: 1_048_576 } });
  assert.equal(svc.get(owner).used, 20_000);
});
