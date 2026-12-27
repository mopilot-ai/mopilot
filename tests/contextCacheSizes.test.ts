// The prompt cache stamp and the compaction sizes Claude Code's events leave in a chat's context snapshot (electron/context/contextService.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ContextService, ownerKey } = require('../electron/context/contextService.cjs');

function service(readers: Record<string, (id: string, d: string) => Promise<unknown>> = {}, silent = (_chatId: string) => false) {
  const map = new Map<string, any>();
  let now = 100;
  const svc = new ContextService({
    silent,
    store: { get: (o: string) => map.get(o) ?? null, put: (s: any) => map.set(s.owner, s) },
    publish: () => undefined,
    chatOf: (id: string) => `chat-${id}`,
    readers,
    now: () => ++now,
  });
  return { svc, map };
}

test('Claude Code: each request stamps the prompt cache, with the lifetime the usage reports or the one for how the chat is paid', () => {
  const { svc } = service();
  const key = 'claude:cache';
  const owner = ownerKey(`chat-${key}`, 'claude', key);
  const assistant = (usage: any) =>
    svc.claudeEvent({ key, kind: 'message', msg: { session_id: 's', type: 'assistant', message: { usage } } });
  assistant({ input_tokens: 500 });
  assert.deepEqual(svc.get(owner).cache.ttlMs, 3_600_000);
  // a request that wrote the short cache says so, with the size unchanged
  assistant({ input_tokens: 500, cache_creation: { ephemeral_5m_input_tokens: 9 } });
  assert.equal(svc.get(owner).cache.ttlMs, 300_000);
  assert.equal(svc.get(owner).used, 500);
  const seen: any[] = [];
  const keyed = new ContextService({
    store: { get: () => null, put: (s: any) => seen.push(s) },
    publish: () => undefined,
    chatOf: (id: string) => `chat-${id}`,
    readers: {},
    billing: () => 'apiKey',
  });
  keyed.claudeEvent({ key, kind: 'message', msg: { session_id: 's', type: 'assistant', message: { usage: { input_tokens: 1 } } } });
  assert.equal(seen[0].cache.ttlMs, 300_000);
});

test("Claude Code: a compaction's sizes are kept by its row's id, its window now holds what is left, and main's own says so", () => {
  // the chat whose running turn main started on its own (the controller's activeTurn.silent)
  const silent = new Set<string>();
  const { svc } = service({}, (chatId) => silent.has(chatId));
  const key = 'claude:sizes';
  const chat = `chat-${key}`;
  const owner = ownerKey(chat, 'claude', key);
  const msg = (m: any) => svc.claudeEvent({ key, kind: 'message', msg: { session_id: 'sid', ...m } });
  msg({ type: 'assistant', message: { usage: { input_tokens: 190000 } } });
  // the user's own compaction
  msg({
    type: 'system',
    subtype: 'compact_boundary',
    uuid: 'u1',
    compact_metadata: { trigger: 'manual', pre_tokens: 190000, post_tokens: 9000 },
  });
  assert.deepEqual(svc.get(owner).compactions, [{ id: 'u1', before: 190000, after: 9000 }]);
  assert.equal(svc.get(owner).used, 9000);
  // the turn main started on its own is marked
  silent.add(chat);
  msg({ type: 'system', subtype: 'compact_boundary', uuid: 'u2', compact_metadata: { pre_tokens: 160000 } });
  assert.deepEqual(svc.get(owner).compactions.at(-1), { id: 'u2', before: 160000, after: null, auto: true });
  assert.equal(svc.get(owner).used, 9000);
  // the mark is that turn's: it ended however it ended (failed, stopped), and the person's Retry or later /compact is theirs
  silent.delete(chat);
  msg({ type: 'system', subtype: 'compact_boundary', uuid: 'u3' });
  assert.equal(svc.get(owner).compactions.at(-1).auto, undefined);
  // a boundary with no id is no row
  msg({ type: 'system', subtype: 'compact_boundary' });
  assert.equal(svc.get(owner).compactions.length, 3);
});

test("without a controller to ask, no compaction reads as main's own", () => {
  const svc = new ContextService({
    store: { get: () => null, put: () => undefined },
    publish: () => undefined,
    chatOf: (id: string) => id,
    readers: {},
  });
  assert.equal(svc.silent('c'), false);
});

test('a conversation that starts over leaves no sizes behind', () => {
  const { svc } = service();
  const key = 'claude:reset';
  const owner = ownerKey(`chat-${key}`, 'claude', key);
  svc.claudeEvent({ key, kind: 'message', msg: { session_id: 's', type: 'assistant', message: { usage: { input_tokens: 500 } } } });
  assert.equal(svc.get(owner).used, 500);
  svc.claudeEvent({ key, kind: 'message', msg: { session_id: 's', type: 'conversation_reset', new_conversation_id: 'n2' } });
  assert.equal(svc.get(owner).used, null);
  assert.equal(svc.get(owner).compactions, undefined);
});

test('a compaction that ends without its boundary leaves no row to size', () => {
  const { svc } = service();
  const key = 'claude:status';
  const owner = ownerKey(`chat-${key}`, 'claude', key);
  svc.claudeEvent({ key, kind: 'message', msg: { session_id: 's', type: 'assistant', message: { usage: { input_tokens: 500 } } } });
  svc.claudeEvent({ key, kind: 'message', msg: { session_id: 's', type: 'system', subtype: 'status', compact_result: 'success' } });
  assert.equal(svc.get(owner).compactions, undefined);
  assert.equal(svc.get(owner).stale, 'compacted');
});

test('the snapshots with a prompt cache are listed with their chat and native session, the others not', () => {
  const rows = new Map<string, any>([
    [ownerKey('c1', 'claude', 'k1'), { cache: { at: 7, ttlMs: 1 } }],
    [ownerKey('c2', 'codex', 't'), { cache: null }],
    ['not an owner', { cache: { at: 9, ttlMs: 1 } }],
  ]);
  const svc = new ContextService({
    store: { get: () => null, put: () => undefined, loaded: () => rows },
    publish: () => undefined,
    chatOf: (id: string) => id,
    readers: {},
  });
  assert.deepEqual(
    [...svc.cached()].map(({ chatId, nativeId, at }: any) => [chatId, nativeId, at]),
    [['c1', 'k1', 7]],
  );
});

test("Claude Code: the summary line after a boundary joins the compaction's sizes, so its row read back from the transcript keeps them", () => {
  const { svc } = service();
  const key = 'claude:saved';
  const owner = ownerKey(`chat-${key}`, 'claude', key);
  const msg = (m: any) => svc.claudeEvent({ key, kind: 'message', msg: { session_id: 'sid', ...m } });
  msg({ type: 'assistant', message: { usage: { input_tokens: 300000 } } });
  // the real order of a /compact
  msg({ type: 'system', subtype: 'status', status: 'compacting' });
  msg({ type: 'system', subtype: 'status', status: null, compact_result: 'success' });
  msg({ type: 'system', subtype: 'init' });
  msg({
    type: 'system',
    subtype: 'compact_boundary',
    uuid: 'B',
    compact_metadata: { trigger: 'manual', pre_tokens: 300000, post_tokens: 21000 },
  });
  // a synthetic user message with a parent (a tool's) or before any boundary is not it
  msg({ type: 'user', uuid: 'X', isSynthetic: true, parent_tool_use_id: 'tool' });
  msg({ type: 'user', uuid: 'Y', isSynthetic: false });
  msg({ type: 'user', uuid: 'S', isSynthetic: true, isReplay: false, message: { content: 'This session is being continued' } });
  msg({ type: 'user', uuid: 'O', isReplay: true, message: { content: '<local-command-stdout>Compacted </local-command-stdout>' } });
  assert.deepEqual(svc.get(owner).compactions, [{ id: 'B', saved: 'S', before: 300000, after: 21000 }]);
  // only the first one after the boundary, and one without an id adds nothing
  msg({ type: 'user', uuid: 'S2', isSynthetic: true });
  assert.equal(svc.get(owner).compactions[0].saved, 'S');
  msg({ type: 'system', subtype: 'compact_boundary', uuid: 'B2', compact_metadata: { pre_tokens: 1 } });
  msg({ type: 'user', isSynthetic: true });
  assert.equal(svc.get(owner).compactions.at(-1).saved, undefined);
});
