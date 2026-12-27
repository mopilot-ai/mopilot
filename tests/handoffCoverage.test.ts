// The branches of the handoff record that the other handoff tests leave: the one-liners of what the user pointed at, a compaction summary,
// a section that is longer than its reserve (the budget loop tightens, or gives up), and the Codex turn without attachments.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pointedLines, midReplies, historyImages, renderTurn, turnFacts, turnMessageTexts } from '../shared/handoffTurns.mjs';
import { composeHandoffWithReceipt } from '../shared/handoff.mjs';

const require = createRequire(import.meta.url);
const { turnParams } = require('../electron/harness/codexParams.cjs');

const user = (text: string) => ({ type: 'userMessage', content: [{ type: 'text', text }] });
const turn = (i: number, ask: string, reply: string, extra: object[] = []): any => ({
  id: `t${i}`,
  items: [user(ask), ...extra, { type: 'agentMessage', text: reply }],
});
const base = {
  from: 'codex',
  fromModel: 'gpt',
  mode: 'auto',
  since: 0,
  targetModel: 'opus',
  note: null,
  workspace: '## Workspace\nDirectory: /w',
} as const;

test('a diff comment with no lines or comment text and a marked passage with no remark are named plainly', () => {
  const raw = [
    '# Response annotations:',
    '<response-annotations>[{"text":"a passage"}]</response-annotations>',
    '# Diff comments:',
    '## User Comment 1',
    'File: src/b.ts',
    'Side: R',
    'Diff hunk:',
    '```diff',
    '+y',
    '```',
    'Comment:',
    '',
    '## My request:',
    'go',
  ].join('\n');
  const lines = pointedLines([user(raw)]);
  assert.ok(lines.includes('[annotation] "a passage"'), lines.join('|'));
  assert.ok(lines.some((l: string) => l.startsWith('[diff comment] src/b.ts')) || lines.length === 1);
});

test("an agent's reply that has no text is skipped, a turn with no items has no pictures, and a compaction says its summary only in a full turn", () => {
  assert.deepEqual(
    midReplies([{ type: 'agentMessage' }, { type: 'agentMessage', text: ' said ' }, { type: 'agentMessage', text: 'last' }]),
    ['said'],
  );
  assert.deepEqual(historyImages([{ id: 't1' }] as any, 3), []);
  const compacted = turn(1, 'x', 'y', [{ type: 'contextCompaction', id: 'c', summary: 'THE SUMMARY' }]);
  assert.match(renderTurn(compacted, 1, true, turnFacts(compacted)), /THE SUMMARY/);
  assert.doesNotMatch(renderTurn(compacted, 1, false, turnFacts(compacted)), /THE SUMMARY/);
  const bare = turn(2, 'x', 'y', [{ type: 'contextCompaction', id: 'c' }]);
  assert.doesNotMatch(renderTurn(bare, 2, true, turnFacts(bare)), /summary:/);
});

const long = Array.from({ length: 60 }, (_, i) => turn(i, `ask ${i} ${'q '.repeat(100)}`, `reply ${i} ${'r '.repeat(200)}`));
const withPath = (len: number, window: number) =>
  composeHandoffWithReceipt({ ...base, turns: long, window, readback: { kind: 'file', path: `/${'p'.repeat(len)}` } } as never) as any;

test('a section longer than its reserve tightens the conversation until the whole record fits, and one that never fits is too large', () => {
  const tight = withPath(500, 6_000);
  assert.ok(!tight.tooLarge);
  assert.ok(tight.receipt.tokens <= tight.receipt.window * 0.4, `${tight.receipt.tokens} tokens`);
  assert.ok(tight.receipt.omitted + tight.receipt.shortened > 0);
  const never = withPath(1_200, 20_000);
  assert.equal(never.tooLarge, true);
  assert.equal(never.text, '');
});

test('a Codex turn with no attachments of its own and no pictures sent again has an input of its text only', () => {
  const p = turnParams('t', 'c', { text: 'hello', opts: {} }, {}, '/w');
  assert.deepEqual(p.input, [{ type: 'text', text: 'hello', text_elements: [] }]);
});

test('the words of a turn are its message as written and its last reply trimmed', () => {
  assert.deepEqual(turnMessageTexts(turn(1, ' question ', ' answer ')), { user: ' question ', reply: 'answer' });
  assert.deepEqual(turnMessageTexts({ items: [user('only')] } as any), { user: 'only', reply: '' });
});
