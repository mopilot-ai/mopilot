// What opencode and Antigravity kept of a terminal chat, as transcript records (electron/harness/acp/nativeHistory.cjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { agyMessages, opencodeMessages, recordsOf, guarded, MAX_MESSAGES } = createRequire(import.meta.url)(
  '../electron/harness/acp/nativeHistory.cjs',
);

const step = (o: Record<string, unknown>) => JSON.stringify({ step_index: 1, status: 'DONE', created_at: '2026-11-30T12:02:45Z', ...o });

test('Antigravity: the words of a person and the text replies, nothing else', () => {
  const file = [
    step({
      source: 'USER_EXPLICIT',
      type: 'USER_INPUT',
      content: '<USER_REQUEST>\nfix the bug\n</USER_REQUEST>\n<USER_SETTINGS_CHANGE>x</USER_SETTINGS_CHANGE>',
    }),
    step({ source: 'MODEL', type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command' }] }),
    step({ source: 'MODEL', type: 'GENERIC', content: 'a tool output' }),
    step({ source: 'SYSTEM', type: 'SYSTEM_MESSAGE', content: 'system' }),
    step({ source: 'MODEL', type: 'PLANNER_RESPONSE', content: '  Fixed it.  ' }),
    step({ source: 'MODEL', type: 'PLANNER_RESPONSE', content: '   ' }),
    step({ source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'ERROR', content: 'failed one' }),
    step({ source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'no wrapper here' }),
    step({ source: 'USER_EXPLICIT', type: 'USER_INPUT', content: '<USER_REQUEST>\n\n</USER_REQUEST>' }),
    'not json',
    '',
    JSON.stringify([1]),
    step({ source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: 1_700_000_000, content: 'numeric time' }),
    step({ source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: 'garbage', content: 'bad time' }),
  ].join('\n');
  const got = agyMessages(file);
  assert.deepEqual(
    got.map((m: any) => [m.role, m.text]),
    [
      ['user', 'fix the bug'],
      ['assistant', 'Fixed it.'],
      ['user', 'no wrapper here'],
      ['user', 'numeric time'],
      ['user', 'bad time'],
    ],
  );
  assert.equal(got[0].at, Date.parse('2026-11-30T12:02:45Z'));
  assert.equal(got[3].at, 1_700_000_000_000);
  assert.equal(got[4].at, 0);
});

test('a long chat keeps its newest messages', () => {
  const lines = Array.from({ length: MAX_MESSAGES + 5 }, (_, i) => step({ source: 'USER_EXPLICIT', type: 'USER_INPUT', content: `m${i}` }));
  const got = agyMessages(lines.join('\n'));
  assert.equal(got.length, MAX_MESSAGES);
  assert.equal(got.at(-1).text, `m${MAX_MESSAGES + 4}`);
});

/** A db whose prepare() answers by the table the statement names. */
const fakeDb = (parts: unknown[], messages: unknown[]) => ({
  prepare: (sql: string) => ({ all: () => (sql.includes('FROM part') ? parts : messages) }),
});

test('opencode: text parts joined under each message of a person or the model', () => {
  const db = fakeDb(
    [
      { message_id: 'm1', data: JSON.stringify({ type: 'text', text: 'hello' }) },
      { message_id: 'm1', data: JSON.stringify({ type: 'text', text: 'there' }) },
      { message_id: 'm1', data: JSON.stringify({ type: 'text', text: 'hidden', synthetic: true }) },
      { message_id: 'm2', data: JSON.stringify({ type: 'tool', tool: 'bash' }) },
      { message_id: 'm2', data: JSON.stringify({ type: 'text', text: 'answer' }) },
      { message_id: 'm3', data: JSON.stringify({ type: 'text', text: 'orphan role' }) },
      { message_id: 'm4', data: 'not json' },
      { message_id: 'm4', data: JSON.stringify([1]) },
      { message_id: 'm5', data: JSON.stringify({ type: 'text', text: 'late' }) },
    ],
    [
      { id: 'm1', time_created: 1_700_000_000_000, data: JSON.stringify({ role: 'user' }) },
      { id: 'm2', time_created: 1_700_000_001_000, data: JSON.stringify({ role: 'assistant' }) },
      { id: 'm3', time_created: 1_700_000_002_000, data: JSON.stringify({ role: 'system' }) },
      { id: 'm4', time_created: 1, data: JSON.stringify({ role: 'user' }) },
      { id: 'mx', time_created: 1, data: 'not json' },
      { id: 'my', time_created: 1, data: JSON.stringify('text') },
      { id: 'm5', time_created: 'x', data: JSON.stringify({ role: 'user' }) },
    ],
  );
  const got = opencodeMessages(db, 's1');
  assert.deepEqual(
    got.map((m: any) => [m.role, m.text, m.at]),
    [
      ['user', 'hello\nthere', 1_700_000_000_000],
      ['assistant', 'answer', 1_700_000_001_000],
      ['user', 'late', 0],
    ],
  );
  const many = Array.from({ length: MAX_MESSAGES + 2 }, (_, i) => ({
    id: `n${i}`,
    time_created: i + 1,
    data: JSON.stringify({ role: 'user' }),
  }));
  const parts = many.map((m) => ({ message_id: m.id, data: JSON.stringify({ type: 'text', text: m.id }) }));
  assert.equal(opencodeMessages(fakeDb(parts, many), 's').length, MAX_MESSAGES);
});

test('records: a turn a message, its replies after it, replies before any message left out', () => {
  let n = 0;
  const recs = recordsOf(
    [
      { role: 'assistant', text: 'stray', at: 1 },
      { role: 'user', text: 'q1', at: 10 },
      { role: 'assistant', text: 'a1', at: 11 },
      { role: 'assistant', text: 'a1b', at: 0 },
      { role: 'user', text: 'q2', at: 20 },
    ],
    () => `id${++n}`,
  );
  assert.deepEqual(
    recs.map((r: any) => [r.t, r.turnId, r.at]),
    [
      ['user', 'id1', 10],
      ['update', 'id1', 11],
      ['update', 'id1', 11],
      ['end', 'id1', 20],
      ['user', 'id3', 20],
      ['end', 'id3', 20],
    ],
  );
  assert.deepEqual(recs[0].user.content, [{ type: 'text', text: 'q1' }]);
  assert.equal(recs[1].update.sessionUpdate, 'agent_message_chunk');
  assert.deepEqual(
    recordsOf([], () => 'x'),
    [],
  );
});

test('a reader that throws gives no messages', () => {
  assert.deepEqual(
    guarded('a file', () => {
      throw new Error('locked');
    }),
    [],
  );
  assert.deepEqual(
    guarded('a file', () => [{ role: 'user', text: 'x', at: 1 }]),
    [{ role: 'user', text: 'x', at: 1 }],
  );
});

test('a time in seconds reads as milliseconds', () => {
  const [m] = agyMessages(step({ source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'hi', created_at: 1_700_000_000 }));
  assert.equal(m.at, 1_700_000_000_000);
  // a time that is neither a number nor text reads as unknown
  const [n] = agyMessages(step({ source: 'USER_EXPLICIT', type: 'USER_INPUT', content: 'hi', created_at: null }));
  assert.equal(n.at, 0);
});
