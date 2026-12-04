// electron/session/orchestration/watchdogEvents.cjs: Codex, Claude Code and ACP tool events read as the same signals, with identical calls and results telling themselves alike and ids, times and terminals left out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { watched } from './support/orchestration-watchdog.ts';

const require = createRequire(import.meta.url);
const { ToolEvents, MAX_PENDING } = require('../electron/session/orchestration/watchdogEvents.cjs');
const { TICK_MS } = require('../electron/session/orchestration/watchdog.cjs');

const reader = (wanted = true) =>
  new ToolEvents({
    wanted: () => wanted,
    controller: {
      chatOf: (k: string) => k,
      requestChat: (k: string) => k.split('/')[0],
      requestThread: (k: string) => k.split('/')[0],
      isCurrentSource: () => true,
    },
  });
const ends = (r: any) => r.signals.filter((s: any) => s.type === 'end');

test('Codex: tool items start and end; the same call and result match, a sub-agent has its own lane', () => {
  const tools = reader();
  const done = (item: any, threadId = 'c') => ends(tools.read('codex', { method: 'item/completed', params: { threadId, item } }))[0];
  const cmd = { type: 'commandExecution', command: 'ls', cwd: '/r', status: 'completed', aggregatedOutput: 'a', exitCode: 0 };
  const a = done({ ...cmd, id: '1', durationMs: 5, processId: 1 });
  assert.equal(a.same, done({ ...cmd, id: '2', durationMs: 9, processId: 2 }).same);
  assert.notEqual(a.same, done({ ...cmd, id: '3', aggregatedOutput: 'b' }).same);
  assert.deepEqual([a.failed, done({ ...cmd, id: '4', status: 'failed' }).failed], [false, true]);
  assert.equal(done({ type: 'dynamicToolCall', id: '5', tool: 't', success: false }).failed, true);
  assert.deepEqual(
    [done({ ...cmd, id: '6', status: 'declined' }).failed, done({ ...cmd, id: '6', status: 'declined' }).same],
    [null, null],
  );
  assert.equal(done({ type: 'webSearch', id: '7', query: 'q' }).same, null);
  assert.ok(done({ type: 'webSearch', id: '8', query: 'q', results: ['r'] }).same);
  assert.equal(done(cmd, 'c'), undefined, 'an item with no id is no call');
  assert.equal(done({ ...cmd, id: '9' }, 'c/sub').lane, 'c/sub');
  const read = (msg: any) => tools.read('codex', msg);
  assert.deepEqual(read({ method: 'item/agentMessage/delta', params: { threadId: 'c' } }).signals, [{ type: 'progress' }]);
  assert.deepEqual(read({ method: 'item/updated', params: { threadId: 'c', item: { ...cmd, id: '1' } } }).signals, [{ type: 'progress' }]);
  assert.equal(read({ id: 3, method: 'item/commandExecution/requestApproval', params: { threadId: 'c' } }), null);
  assert.equal(read({ method: 'thread/name/updated', params: { threadId: 'c' } }), null);
  assert.equal(read({ method: 'turn/started', params: {} }), null);
  assert.equal(read(null), null);
  assert.equal(reader(false).read('codex', { method: 'turn/started', params: { threadId: 'c' } }), null);
  assert.equal(tools.read('gemini', {}), null);
});

test('Claude Code: tool_use and tool_result, errors failing, sub-agents in their own lane', () => {
  const tools = reader();
  const read = (msg: any) => tools.read('claude', { kind: 'message', key: 'c', msg });
  const call = (id: string, content = 'out', is_error = false, parent?: string) => {
    const base = parent ? { parent_tool_use_id: parent } : {};
    const use = { type: 'tool_use', id, name: 'Bash', input: { command: 'ls' } };
    const started = read({ type: 'assistant', ...base, message: { content: [use, { type: 'text', text: 'x' }] } });
    assert.deepEqual(started.signals[1], { type: 'start', lane: parent ?? '', id });
    return ends(read({ type: 'user', ...base, message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] } }))[0];
  };
  const a = call('1');
  assert.equal(a.same, call('2').same);
  assert.notEqual(a.same, call('3', 'other').same);
  assert.equal(call('4', 'boom', true).failed, true);
  assert.equal(call('5', 'out', false, 'task1').lane, 'task1');
  assert.equal(ends(read({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'unseen' }] } }))[0].same, null);
  assert.deepEqual(read({ type: 'user', message: { content: 'typed' } }).signals, [{ type: 'progress' }]);
  assert.equal(read({ type: 'system', subtype: 'api_retry' }), null);
  assert.equal(tools.read('claude', { kind: 'tasks', key: 'c' }), null);
  assert.equal(reader(false).read('claude', { kind: 'message', key: 'c', msg: { type: 'assistant' } }), null);
});

test('ACP: updates merge into one call; a terminal id and timings do not make results differ', () => {
  const tools = reader();
  const read = (update: any) => tools.read('acp', { kind: 'update', key: 'c', update });
  const call = (id: string, end: any = {}) => {
    const started = read({ sessionUpdate: 'tool_call', toolCallId: id, kind: 'execute', title: 'ls', rawInput: { command: 'ls' } });
    assert.deepEqual(started.signals[1], { type: 'start', lane: '', id });
    read({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'in_progress', title: null });
    const content = [
      { type: 'content', content: { type: 'text', text: 'a' } },
      { type: 'terminal', terminalId: id },
    ];
    return ends(read({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed', content, ...end }))[0];
  };
  const a = call('1', { rawOutput: { output: 'a', duration: 1 } });
  assert.equal(a.same, call('2', { rawOutput: { output: 'a', duration: 7 } }).same);
  assert.equal(a.failed, false);
  assert.equal(call('3', { status: 'failed' }).failed, true);
  assert.equal(call('4', { rawOutput: { exitCode: 1 } }).failed, true);
  assert.equal(call('5', { rawOutput: { metadata: { exit: 2 } } }).failed, true);
  assert.equal(ends(read({ sessionUpdate: 'tool_call', toolCallId: '6', kind: 'read', status: 'completed' }))[0].failed, false);
  assert.deepEqual(read({ sessionUpdate: 'agent_message_chunk' }).signals, [{ type: 'progress' }]);
  assert.deepEqual(read({ sessionUpdate: 'tool_call' }).signals, [{ type: 'progress' }]);
  assert.equal(read({ sessionUpdate: 'usage_update' }), null);
  assert.deepEqual(tools.read('acp', { kind: 'turnStart', key: 'c' }).signals, [{ type: 'progress' }, { type: 'turn' }]);
  assert.equal(tools.read('codex', { method: 'turn/started', params: { threadId: 'c' } }).signals.at(-1).type, 'turn');
  assert.equal(tools.read('codex', { method: 'turn/started', params: { threadId: 'c/sub' } }).signals.length, 1);
  assert.deepEqual(tools.read('acp', { kind: 'question', key: 'c' }).signals, []);
  assert.deepEqual(tools.read('acp', { kind: 'permission', key: 'c' }).signals, []);
  assert.equal(tools.read('acp', { kind: 'closed', key: 'c' }), null);
  assert.equal(reader(false).read('acp', { kind: 'permission', key: 'c' }), null);
  for (let i = 0; i <= MAX_PENDING; i++) read({ sessionUpdate: 'tool_call', toolCallId: `p${i}` });
  assert.equal(tools.pending.get('c').size, MAX_PENDING);
  tools.forget('c');
  assert.equal(tools.pending.size, 0);
});

test('each harness stalls the same way through the watchdog; a card event alone arms the watch', async (t) => {
  const claude = await watched(t);
  const msg = (type: string, content: any) =>
    claude.live('claude', { kind: 'message', key: claude.id, msg: { type, message: { content } } });
  for (let i = 0; i < 6; i++) {
    claude.pass(3 * TICK_MS);
    msg('assistant', [{ type: 'tool_use', id: `u${i}`, name: 'Read', input: { file_path: '/a' } }]);
    msg('user', [{ type: 'tool_result', tool_use_id: `u${i}`, content: 'same' }]);
  }
  assert.equal(claude.stall().kind, 'loop');
  const acp = await watched(t);
  for (let i = 0; i < 5; i++)
    acp.live('acp', {
      kind: 'update',
      key: acp.id,
      update: { sessionUpdate: 'tool_call', toolCallId: `a${i}`, status: 'failed', rawOutput: { n: i } },
    });
  assert.equal(acp.stall().kind, 'failures');
  const card = await watched(t);
  card.live('acp', { kind: 'question', key: card.id });
  card.live('claude', null);
  assert.equal(card.dog.records.size, 1);
  assert.ok(card.clock.pending > 0);
});

test('Codex: calls that differ only in who they are sent to, or in what they answer about, are not the same', () => {
  const tools = reader();
  const same = (item: any) => ends(tools.read('codex', { method: 'item/completed', params: { threadId: 'c', item } }))[0].same;
  const collab = { type: 'collabAgentToolCall', id: '1', tool: 'closeAgent', status: 'completed', receiverThreadIds: ['a'] };
  assert.notEqual(same(collab), same({ ...collab, id: '2', receiverThreadIds: ['b'] }));
  const wait = { ...collab, tool: 'wait', agentsStates: { a: { status: 'running', message: null } } };
  assert.notEqual(same(wait), same({ ...wait, agentsStates: { a: { status: 'completed', message: 'done' } } }));
  const dynamic = { type: 'dynamicToolCall', id: '3', tool: 't', namespace: 'one', status: 'completed', success: true };
  assert.notEqual(same(dynamic), same({ ...dynamic, namespace: 'two' }));
  const image = { type: 'imageGeneration', id: '4', status: 'completed', result: '', revisedPrompt: 'cat', failure: null };
  assert.notEqual(same(image), same({ ...image, revisedPrompt: 'dog' }));
});

test('arguments are compared whole on every harness; only a result loses what differs by time', () => {
  const tools = reader();
  const args = [{ start_time: 1 }, { end_time: 1 }, { timeout: 1 }, { runtime: 'a' }, { duration: 1 }, { time: 1 }, { timestamp: 1 }];
  const codex = (item: any) => ends(tools.read('codex', { method: 'item/completed', params: { threadId: 'c', item } }))[0].same;
  const claude = (input: any, content: any) => {
    tools.read('claude', {
      kind: 'message',
      key: 'c',
      msg: { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'x', name: 't', input }] } },
    });
    const msg = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x', content }] } };
    return ends(tools.read('claude', { kind: 'message', key: 'c', msg }))[0].same;
  };
  const acp = (rawInput: any, rawOutput: any, more: any = {}) =>
    ends(
      tools.read('acp', {
        kind: 'update',
        key: 'c',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'y',
          kind: 'read',
          title: 'Read',
          status: 'completed',
          rawInput,
          rawOutput,
          ...more,
        },
      }),
    )[0].same;
  for (const arg of args) {
    const other = Object.fromEntries(Object.keys(arg).map((k) => [k, 'other']));
    const mcp = (a: any) => codex({ type: 'mcpToolCall', id: '1', server: 's', tool: 't', status: 'completed', arguments: a });
    assert.notEqual(mcp(arg), mcp(other), `Codex ${Object.keys(arg)}`);
    assert.notEqual(claude(arg, 'r'), claude(other, 'r'), `Claude ${Object.keys(arg)}`);
    assert.notEqual(acp(arg, 'r'), acp(other, 'r'), `ACP ${Object.keys(arg)}`);
  }
  const timed = (n: number) => ({ text: 'a', durationMs: n, elapsed_ms: n, start_time: n, endTime: n, timestamp: n, time: n });
  assert.equal(acp({}, timed(1)), acp({}, timed(2)));
  assert.equal(claude({}, [timed(1)]), claude({}, [timed(2)]));
  assert.notEqual(acp({}, { runtime: 'a' }), acp({}, { runtime: 'b' }));
  // an ACP call names its file by its locations
  assert.notEqual(acp({}, 'r', { locations: [{ path: '/a' }] }), acp({}, 'r', { locations: [{ path: '/b' }] }));
  assert.notEqual(acp({}, 'r', { _meta: { toolName: 'a' } }), acp({}, 'r', { _meta: { toolName: 'b' } }));
});
