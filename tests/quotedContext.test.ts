// What a sent message quotes (shared/quotedContext.mjs): short parts a phone can show, the same from the computer's saved row and from the message of a turn still running.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { quotedIn, quotedParts } from '../shared/quotedContext.mjs';
import { withSelections } from '../shared/selections.mjs';
import { parseUserText } from '../shared/userText.mjs';
import { displayRows, row, snapshot } from '../mobile/src/presentation/thread';
import { lastTurn } from '../mobile/src/presentation/workingLine';

const require = createRequire(import.meta.url);
const { rowsOf, MAX_TOTAL } = require('../electron/capabilities/browser/chromePanelLive.cjs');

const QUOTE = { quote: { path: '/code/app/src/main.ts', startLine: 12, endLine: 14 }, text: 'const a = 1;\nconst b = 2;' };
const DIFF = {
  diff: { path: 'src/ui.tsx', startSide: 'R', startLine: 3, endSide: 'R', endLine: 3, hunk: '+ added' },
  annotation: 'Why this?',
};
const sent = (words: string, ...with_: any[]) => ({
  id: 'u',
  type: 'userMessage',
  content: [{ type: 'text', text: withSelections(words, with_) }],
});
const PARTS = [
  { file: 'main.ts', lines: '12-14', text: 'const a = 1;\nconst b = 2;' },
  { text: 'picked words' },
  { text: 'The reply said this', note: 'Shorter, please' },
  { file: 'ui.tsx', lines: '3', text: '+ added', note: 'Why this?' },
];
const message = sent('Tidy this up', QUOTE, 'picked words', { text: 'The reply said this', annotation: 'Shorter, please' }, DIFF);

test('a message with quotes reads as its own words, with each quote beside them: live, saved, and from a machine', () => {
  const live = row(message, 'items');
  assert.equal(live.text, 'Tidy this up', 'the parts the app put around the words are not shown as words');
  assert.deepEqual(live.quoted, PARTS);
  const saved = rowsOf([{ id: 't', items: [message] }]).rows[0];
  assert.deepEqual([saved.text, saved.quoted], ['Tidy this up', PARTS]);
  assert.deepEqual(row(saved, 'rows').quoted, PARTS, 'the saved row says the same');
  // a machine's Host saves the message as its agent got it
  const machine = row({ role: 'user', text: message.content[0].text }, 'rows');
  assert.deepEqual([machine.text, machine.quoted], ['Tidy this up', PARTS]);
  const history = [{ role: 'user', text: saved.text, quoted: saved.quoted, id: 'u' }];
  const shown = displayRows(snapshot({ rev: 1, feedSeq: 0, session: {}, itemsShape: 'items', history, items: [message] }));
  assert.deepEqual([shown.length, shown[0].text, shown[0].quoted], [1, 'Tidy this up', PARTS], 'one message, not raw once its turn runs');
});

test('a message without quotes has none, and what a computer sent that cannot be read is left out', () => {
  assert.deepEqual(row(sent('Hello'), 'items'), { role: 'user', text: 'Hello' });
  assert.equal('quoted' in rowsOf([{ id: 't', items: [sent('Hello')] }]).rows[0], false);
  assert.deepEqual(row({ role: 'user', text: 'Hi', quoted: 'x' }, 'rows').quoted, []);
  assert.deepEqual(quotedParts([null, 1, {}, { file: ' ', lines: '3' }, { lines: '3' }, { file: 'a.ts', lines: 4, text: '' }]), [
    { file: 'a.ts' },
  ]);
});

test('each part is cut to what it takes to know it again; the same part twice is one, and there are at most twelve', () => {
  const [long] = quotedParts([{ text: '😀'.repeat(400), note: 'n'.repeat(3000) }]);
  assert.ok(long.text!.length <= 281 && long.text!.endsWith('…'));
  assert.equal(long.note!.length, 1001);
  assert.equal(quotedParts([{ text: 'a' }, { text: 'a' }]).length, 1);
  assert.equal(quotedParts(Array.from({ length: 30 }, (_, i) => ({ text: String(i) }))).length, 12);
  const windows = withSelections('x', [{ quote: { path: 'C:\\code\\a.ts', startLine: 1, endLine: 1 }, text: 'q' }]);
  assert.deepEqual(quotedIn(parseUserText(windows)), [{ file: 'a.ts', lines: '1', text: 'q' }]);
  assert.deepEqual(quotedIn({ annotations: [], selections: [], quotes: [{ path: '/', startLine: 1, endLine: 2, text: 'q' }] }), [
    { file: '/', lines: '1-2', text: 'q' },
  ]);
});

test('an answer to a question the agent asked shows the question above it', () => {
  const reply = `<send_user_message_question_reply>\n${JSON.stringify([{ question: 'Which colour?', answer: 'Blue' }])}\n</send_user_message_question_reply>`;
  const shown = row({ type: 'userMessage', content: [{ type: 'text', text: reply }] }, 'items');
  assert.deepEqual([shown.text, shown.quoted], ['Blue', [{ text: 'Which colour?' }]]);
});

test("a saved row's quotes count toward what one read may weigh", () => {
  const heavy = sent('x', { text: 'q'.repeat(280), annotation: 'n'.repeat(1000) });
  const one = JSON.stringify(rowsOf([{ id: 't', items: [heavy] }]).rows[0].quoted).length + 1;
  const turns = Array.from({ length: 60 }, (_, i) => ({
    id: `t${i}`,
    items: [
      { ...heavy, id: `u${i}` },
      { id: `a${i}`, type: 'agentMessage', text: 'y'.repeat(8000) },
    ],
  }));
  const { rows, clipped } = rowsOf(turns);
  assert.equal(clipped, true);
  const weight = rows.reduce((sum: number, r: any) => sum + r.text.length + (r.quoted ? one - 1 : 0), 0);
  assert.ok(weight <= MAX_TOTAL, `${weight}`);
});

test('Try again has the message as its agent got it, quotes and all, and its words for the bubble', () => {
  const machine = row({ role: 'user', text: message.content[0].text }, 'rows');
  assert.deepEqual(lastTurn([machine]), { you: 'Tidy this up', asSent: message.content[0].text, reply: null });
  assert.deepEqual(lastTurn([row(message, 'items')]).asSent, message.content[0].text);
  assert.deepEqual(lastTurn([row({ role: 'user', text: 'Hi' }, 'rows')]), { you: 'Hi', reply: null });
  assert.deepEqual(lastTurn([]), { you: null, reply: null });
});

test('a saved message that quotes is sent again whole: the newest one comes with what its agent got, and one without it is not offered', () => {
  const answer = { id: 'a', type: 'agentMessage', text: 'Done.' };
  const later = { ...message, id: 'u2' };
  const { rows } = rowsOf([
    { id: 't1', items: [message, answer] },
    { id: 't2', items: [later] },
  ]);
  assert.deepEqual(
    rows.map((r: any) => r.asSent),
    [undefined, undefined, message.content[0].text],
    'only the newest message can be sent again',
  );
  assert.equal(lastTurn(rows.map((r: any) => row(r, 'rows'))).asSent, message.content[0].text);
  assert.equal(
    'asSent' in
      rowsOf([
        { id: 't1', items: [message] },
        { id: 't2', items: [sent('Go on')] },
      ]).rows[0],
    false,
  );
  assert.equal('asSent' in rowsOf([{ id: 't', items: [sent('Hello')] }]).rows[0], false, 'its text is all there is');
  // a computer of before, or a message too long to carry: the words alone would be another message
  const [saved] = rowsOf([{ id: 't', items: [sent('Tidy this up', { text: 'q'.repeat(20_000), annotation: 'n' })] }]).rows;
  assert.equal('asSent' in saved, false);
  assert.deepEqual(lastTurn([row(saved, 'rows')]), { you: 'Tidy this up', cut: true, reply: null });
});
