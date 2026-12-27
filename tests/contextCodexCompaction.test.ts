// electron/context/contextService.cjs: what a Codex compaction's row is told (the size before it, never a guessed one after).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ContextService } = require('../electron/context/contextService.cjs');

const owner = JSON.stringify(['chat-t1', 'codex', 't1']);

function service(silent = false) {
  const kept = new Map<string, any>();
  const svc = new ContextService({
    store: { get: (o: string) => kept.get(o) ?? null, put: (s: any) => kept.set(s.owner, s) },
    publish() {},
    chatOf: () => 'chat-t1',
    readers: {},
    silent: () => silent,
  });
  const report = (used: number) =>
    svc.codexMessage({
      method: 'thread/tokenUsage/updated',
      params: { threadId: 't1', tokenUsage: { last: { totalTokens: used }, total: { totalTokens: used * 2 }, modelContextWindow: 272000 } },
    });
  const item = (method: 'item/started' | 'item/completed', id: string) =>
    svc.codexMessage({ method, params: { threadId: 't1', turnId: 'u', item: { type: 'contextCompaction', id } } });
  return { svc, kept, report, item, facts: () => svc.get(owner)?.compactions ?? [] };
}

test('the size the context had when it started is kept by item id, whatever is reported while it runs', () => {
  const t = service();
  t.report(182_000);
  t.item('item/started', 'c1');
  t.report(9_000);
  t.item('item/completed', 'c1');
  t.report(14_000);
  assert.deepEqual(t.facts(), [{ id: 'c1', before: 182_000, after: null }]);
});

test('one main started on its own says so; a second before the next report has no size of its own', () => {
  const t = service(true);
  t.report(100);
  t.item('item/started', 'c1');
  t.item('item/completed', 'c1');
  t.item('item/started', 'c2');
  t.item('item/completed', 'c2');
  assert.deepEqual(t.facts(), [{ id: 'c1', before: 100, after: null, auto: true }]);
});

test('nothing is kept without a start of its own, a measured size, or a chat still measured', () => {
  const t = service();
  t.item('item/started', 'c0');
  t.item('item/completed', 'c0');
  assert.deepEqual(t.facts(), []);
  t.report(500);
  t.item('item/completed', 'c1');
  t.item('item/started', 'c2');
  t.item('item/completed', 'other');
  assert.deepEqual(t.facts(), []);
  t.report(600);
  t.item('item/started', 'c3');
  t.kept.delete(owner);
  t.item('item/completed', 'c3');
  assert.equal(t.svc.get(owner), null);
});

test('other messages are not compactions', () => {
  const t = service();
  t.svc.codexMessage({ method: 'item/started', params: { threadId: 't1', turnId: 'u', item: { type: 'reasoning', id: 'r' } } });
  assert.deepEqual(t.facts(), []);
});
