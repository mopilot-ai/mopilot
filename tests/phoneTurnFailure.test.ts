// Why a turn stopped, in words with one thing to do about it; a step's detail read back into its command and its output; and the rows a chat was left with as blocks of the same transcript.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cachedBlocks, isKeptRun, keptRunKey } from '../mobile/src/presentation/cachedBlocks';
import { stepDetail } from '../mobile/src/presentation/stepDetail';
import type { KeyedRow } from '../mobile/src/presentation/toolRuns';
import { turnFailure } from '../mobile/src/presentation/turnFailure';

test('each kind of failure has its words and one way on; what no kind fits is said as it came', () => {
  const cases: [string, string, string | null][] = [
    ["You've hit your usage limit.", 'Usage limit reached', 'agent'],
    ['Authentication failed: please run /login', 'Its sign-in expired. Sign in again on that computer.', 'retry'],
    ['The model claude-old does not exist or you do not have access to it.', 'That model is not available.', 'model'],
    ['API Error: 529 {"type":"overloaded_error"}', 'The service is overloaded.', 'retry'],
    ['spawn codex ENOENT', 'It did not start.', 'retry'],
    ['prompt is too long: 210000 tokens > 200000 maximum', 'This chat is too long. Start a new one.', null],
    ['The disk is full.', 'The disk is full.', 'retry'],
  ];
  for (const [message, reason, fix] of cases) assert.deepEqual(turnFailure(message), { reason, fix }, message);
});

test('a detail is the command as typed or the fields of a call, and what came of it; anything cut or unknown stays as it came', () => {
  const none = { command: null, input: null, result: null };
  assert.deepEqual(stepDetail(undefined), none);
  assert.deepEqual(stepDetail('Input (preview)\n"npm test"\n\nResult (preview)\nok 12'), { ...none, command: 'npm test', result: 'ok 12' });
  assert.deepEqual(stepDetail('Input (preview)\n"npm test"'), { ...none, command: 'npm test' });
  assert.deepEqual(stepDetail('Input (preview)\n{"path":"a.ts","lines":[1,2]}'), { ...none, input: 'path: a.ts\nlines: [1,2]' });
  assert.deepEqual(stepDetail('Input (preview)\n{}\n\nResult (preview)\n'), none);
  assert.deepEqual(stepDetail('Input (preview)\n""'), none);
  assert.deepEqual(stepDetail('Input (preview)\n12'), { ...none, input: '12' });
  assert.deepEqual(stepDetail('Input (preview)\n{"path":"a very long'), { ...none, input: '{"path":"a very long' });
  assert.deepEqual(stepDetail('Result (preview)\nno target'), { ...none, result: 'no target' });
  assert.deepEqual(stepDetail('something else'), { ...none, result: 'something else' });
});

test('the rows a chat was left with are the blocks the live ones make, and a kept run is known by the key the live run has', () => {
  const row = (key: string, role: string, text = key): KeyedRow => ({ key, role, text });
  assert.equal(keptRunKey('s1'), 'run:s1');
  const rows = [row('u', 'user'), row('run:s1', 'step', 'Ran 2 commands'), row('run:s3', 'step', 'Read a.ts'), row('a', 'assistant')];
  const blocks = cachedBlocks(rows);
  assert.deepEqual(
    blocks.map((b) => (b.type === 'run' ? [b.key, b.steps.length, isKeptRun(b.steps)] : b.row.key)),
    ['u', ['s1', 1, true], ['s3', 1, true], 'a'],
    'two kept runs never become one',
  );
  // older rows are saved step by step: they fold as the live ones do
  assert.deepEqual(
    cachedBlocks([row('s1', 'step'), row('s2', 'step'), row('a', 'assistant')]).map((b) =>
      b.type === 'run' ? [b.key, b.steps.length] : b.row.key,
    ),
    [['s1', 2], 'a'],
  );
  assert.deepEqual(cachedBlocks([]), []);
});
