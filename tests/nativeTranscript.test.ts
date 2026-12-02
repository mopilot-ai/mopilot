// A native session's items as the chat view's turns (electron/host/nativeTranscript.cjs, #5576 Phase 4): the finished items `host.native.read` serves become the transcript records a MoPilot chat keeps, each turn opened by its prompt and ended, and then turns by the core's own translator, so the prompt, the reply and a tool call draw as in any chat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { recordsOf, nativeTurns } = require('../electron/host/nativeTranscript.cjs');

const tool = (turnId: string) => ({
  t: 'event',
  family: 'acp',
  event: {
    kind: 'update',
    turnId,
    update: {
      sessionUpdate: 'tool_call',
      toolCallId: 'call1',
      title: 'Read notes.md',
      kind: 'read',
      status: 'completed',
      rawInput: { file_path: '/p/notes.md' },
    },
  },
});

test('items become records: a prompt opens its turn, a reply is its text, a tool call its update, and every turn ends', () => {
  const records = recordsOf(
    [
      { t: 'user', turnId: 't1', text: 'What is in notes?' },
      tool('t1'),
      { t: 'assistant', turnId: 't1', text: 'A list.', stopReason: 'end_turn', error: null },
      // a turn the agent began unasked, and one whose reply failed
      { t: 'assistant', turnId: 't2', text: 'Waking up.' },
      { t: 'user', turnId: 't3', text: 42 },
      { t: 'assistant', turnId: 't3', text: '', stopReason: 'refusal', error: 'The model refused.' },
      // not items of a transcript: left out
      null,
      { t: 'title', turnId: 't3', text: 'x' },
      { t: 'user', text: 'no turn' },
      { t: 'event', family: 'acp', event: { kind: 'permission', turnId: 't3', requestId: 'r' } },
      { t: 'event', family: 'acp', event: { kind: 'turnEnd', turnId: 't3' } },
    ],
    5,
  );
  assert.deepEqual(
    records.map((r: any) => [r.t, r.turnId, r.update?.sessionUpdate ?? r.stopReason ?? r.user?.content?.[0]?.text ?? null]),
    [
      ['user', 't1', 'What is in notes?'],
      ['update', 't1', 'tool_call'],
      ['update', 't1', 'agent_message_chunk'],
      ['end', 't1', 'end_turn'],
      ['user', 't2', null],
      ['update', 't2', 'agent_message_chunk'],
      ['end', 't2', 'end_turn'],
      ['user', 't3', null],
      ['update', 't3', 'agent_message_chunk'],
      ['end', 't3', 'refusal'],
    ],
  );
  assert.equal(records.at(-1).error, 'The model refused.');
  assert.ok(records.every((r: any) => r.at === 5));
  assert.deepEqual(recordsOf([], 1), []);
});

test('the turns are made by the translator a chat reads its history with', () => {
  const seen: any[] = [];
  const turns = nativeTurns([{ t: 'user', turnId: 't1', text: 'hi' }], 'native:claude:s1', {
    at: 1,
    build: (records: any[], threadId: string, cwd: string) => (seen.push([records.length, threadId, cwd]), ['turn']),
  });
  assert.deepEqual(turns, ['turn']);
  assert.deepEqual(seen, [[2, 'native:claude:s1', '']]);
  assert.deepEqual(nativeTurns([], 'native:claude:s1', { build: () => assert.fail('nothing to make') }), []);
});

test('on the real core: the prompt, the tool call and the reply are the chat view’s items, in one completed turn', () => {
  const turns = nativeTurns(
    [{ t: 'user', turnId: 't1', text: 'What is in notes?' }, tool('t1'), { t: 'assistant', turnId: 't1', text: 'A list.' }],
    'native:claude:s1',
  );
  assert.equal(turns.length, 1);
  assert.equal(turns[0].id, 't1');
  assert.equal(turns[0].status, 'completed');
  const types = turns[0].items.map((i: any) => i.type);
  assert.equal(types[0], 'userMessage');
  assert.equal(turns[0].items[0].content[0].text, 'What is in notes?');
  assert.equal(types.at(-1), 'agentMessage');
  assert.equal(turns[0].items.at(-1).text, 'A list.');
  assert.equal(types.length, 3, `a step for the tool call: ${types}`);
});
