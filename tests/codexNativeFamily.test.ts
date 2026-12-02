// Listing Codex's own threads has no side effect on the owner's Codex (#5576, Phase 4, slice 3): the Host asks its app-server only while a chat already started it, never starts, restarts or stops it, never opens the tool socket and never runs `codex login status`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCodexFamily, NOT_STARTED_WORDS } from '../host/src/codexFamily.mjs';
import { nativeRequestOf } from '../host/src/codexNativeList.mjs';

function setup() {
  const probes: unknown[] = [];
  const records = new Map();
  const controller: any = {
    chatOf: (id: string) => id,
    requestChat: (id: string) => id,
    isCurrentSource: () => true,
    ref: () => ({ kind: 'codex', id: 'th', key: 'th' }),
    onCodexMessage: () => {},
    onCodexExit: () => [],
    codexStopped: () => {},
    onCodexOutgoing: () => true,
    invalidate: () => {},
  };
  const ctx: any = {
    paths: { dataDir: '/data' },
    state: { has: () => false, get: () => ({ approvals: [], turn: 'idle' }), all: () => [] },
    chats: { records, record: () => undefined, metas: new Map(), get: () => null, patchMeta: () => {}, commit: () => true },
    controller: () => controller,
    emit: () => {},
  };
  let listened = 0;
  const tools: any = { available: true, mcp: { socket: { listen: async () => (listened++, '/sock') } }, registry: {}, sessions: {} };
  const factory = createCodexFamily({ env: {}, which: () => '/bin/codex', probe: (async () => (probes.push(1), true)) as any, tools });
  return { factory, ctx, probes, listened: () => listened };
}

test('before the family is built the capability says Codex has not started, and asks nothing', async () => {
  const { factory } = setup();
  await assert.rejects(
    factory.nativeSessions.list(),
    (e: any) =>
      /has not started on this Host yet/.test(e.message) &&
      e.reason === 'not_started' &&
      e.words === NOT_STARTED_WORDS &&
      e.action === 'start_codex_chat',
  );
});

test('a Host whose app-server no chat has started lists nothing and starts nothing: no check, no login probe, no tool socket, no stop or restart', async () => {
  const { factory, ctx, probes, listened } = setup();
  const family = factory(ctx);
  const server = family.codex.server;
  const stopped: unknown[] = [];
  const sent: unknown[] = [];
  server.stop = () => void stopped.push(1);
  server.send = (m: unknown) => void sent.push(m);
  await assert.rejects(
    factory.nativeSessions.list(),
    (e: any) =>
      /isn't running on this Host/.test(e.message) && e.reason === 'not_started' && /Start a Codex chat on this machine/.test(e.words),
  );
  assert.deepEqual([probes.length, listened(), stopped.length, sent.length, !!server.proc], [0, 0, 0, 0, false]);
});

test('with the app-server up it asks `thread/list` with a timeout inside the list budget and still does none of that; a connection that is down or not yet initialized is refused', async () => {
  const { factory, ctx, probes, listened } = setup();
  const family = factory(ctx);
  const server = family.codex.server;
  const adapter = family.codex;
  const asked: any[] = [];
  adapter.request = async (method: string, params: any, opts: any) => (
    asked.push({ method, params, opts }), { data: [], nextCursor: null }
  );
  server.stop = () => assert.fail('listing must not stop the app-server');
  server.proc = { pid: 1 };
  adapter.readyAt = 0;
  await assert.rejects(factory.nativeSessions.list(), /isn't running/, 'started but not initialized');
  adapter.readyAt = Date.now();
  adapter.down = true;
  await assert.rejects(factory.nativeSessions.list(), /isn't running/, 'down');
  adapter.down = false;
  assert.deepEqual(await factory.nativeSessions.list(), { sessions: [], truncated: false });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].method, 'thread/list');
  assert.equal(asked[0].opts.timeoutMs, 5_000, 'the first page may take the whole 5 s list budget, not the 10 s request bound');
  assert.deepEqual([probes.length, listened()], [0, 0]);
});

test('one native request waits at most the 10 s bound: less when the list has less left, never more', async () => {
  const waited: number[] = [];
  const ask = nativeRequestOf({ proc: {} }, { readyAt: 1, request: async (_m, _p, o) => void waited.push(o.timeoutMs) });
  await ask('thread/list', {});
  await ask('thread/list', {}, { timeoutMs: 300 });
  await ask('thread/list', {}, { timeoutMs: 60_000 });
  assert.deepEqual(waited, [10_000, 300, 10_000]);
});
