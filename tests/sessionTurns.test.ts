// electron/capabilities/tools/sessionTurns.cjs: the turns a handoff named by id, read back as the handoff wrote them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { readTurns, MAX_CHARS } = require('../electron/capabilities/tools/sessionTurns.cjs');

const turn = (i: number, text = 'x') => ({
  id: `t${i}`,
  items: [
    { type: 'userMessage', content: [{ type: 'text', text: `ask ${i}` }] },
    { type: 'agentMessage', text },
  ],
});
const history = (n: number, text?: string) => ({ turns: Array.from({ length: n }, (_, i) => turn(i + 1, text)), omitted: false });

test('the named turns are written as the handoff wrote them, in the order asked', () => {
  const out = readTurns(history(5), ['t4', 't2-t3']);
  assert.ok(out.indexOf('### Turn 4') < out.indexOf('### Turn 2'));
  assert.match(out, /### Turn 3\nUser: ask 3\nAssistant: x/);
  assert.doesNotMatch(out, /Turn 1|Turn 5/);
});

test('ids that name nothing are refused, turns the chat does not have are said, and a history with a gap is not read by id', () => {
  assert.throws(() => readTurns(history(2), ['x1']), { code: 'invalid_turns', message: /Not turn ids: "x1"/ });
  assert.throws(() => readTurns(history(2), []), { code: 'invalid_turns', message: /names no turn/ });
  assert.match(readTurns(history(2), ['t1', 't7']), /No such turn: t7 \(the chat has 2\)/);
  assert.throws(() => readTurns({ ...history(2), omitted: true }, ['t1']), { code: 'unavailable' });
});

test('one read-back is bounded: past its size the rest is left, and past its count the ids are not read', () => {
  const big = history(30, 'w '.repeat(9_000));
  const out = readTurns(big, ['t1-t20']);
  assert.ok(out.length < MAX_CHARS + 2_000);
  assert.match(out, /The rest did not fit; ask for fewer turns at a time\./);
  assert.match(readTurns(history(40), ['t1-t30']), /10 more ids were not read: ask for at most 20 turns at a time\./);
});
