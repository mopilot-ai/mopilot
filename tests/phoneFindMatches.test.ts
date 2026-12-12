// Find in a phone chat, the matching: prompts, replies and plans as they are drawn, oldest first, never steps, notes MoPilot wrote or messages still waiting.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/phone/component-kit';

const path = '../mobile/src/presentation/findMatches';
const { findMatches, matchIndex } = await import(path);

const row = (key: string, role: string, text: string, over: object = {}) => ({ key, role, text, ...over });

test('prompts, replies and plans are searched, each occurrence in order; steps and waiting messages are not', () => {
  const rows = [
    row('u', 'user', 'Flaky test, flaky run'),
    row('s', 'step', 'Ran flaky'),
    row('a', 'assistant', 'The **fla**ky one is [flaky](https://x.test/flaky)'),
    row('l', 'liveUser', 'still FLAKY'),
    row('p', 'preview', 'flaky now'),
    row('pl', 'plan', '- flaky plan'),
    row('o', 'user', 'flaky waiting', { optimistic: true }),
    row('x', 'activity', 'flaky'),
  ];
  const found = findMatches(rows, 'flaky');
  assert.deepEqual(
    found.map((m: any) => `${m.key}:${m.ordinal}`),
    ['u:0', 'u:1', 'a:0', 'a:1', 'l:0', 'p:0', 'pl:0'],
  );
  assert.equal(found[1].found, 'flaky');
  assert.equal(found[4].found, 'FLAKY', 'the words as written');
  // the same rows and term again are the same objects: a streamed delta searches only the row it changed
  assert.equal(findMatches(rows, ' Flaky ')[0], found[0]);
  assert.notEqual(findMatches(rows, 'test')[0], found[0]);
});

test('the line around a match is one line, shortened on both sides; a term of nothing finds nothing', () => {
  const long = `${'a'.repeat(50)}\nneedle ${'b'.repeat(90)}`;
  const [match] = findMatches([row('k', 'user', long)], 'needle');
  assert.ok(match.before.startsWith('…'));
  assert.ok(match.before.endsWith(' '), 'the line break reads as a space');
  assert.ok(match.after.endsWith('…'));
  const [short] = findMatches([row('k2', 'user', 'a needle')], 'needle');
  assert.deepEqual([short.before, short.found, short.after], ['a ', 'needle', '']);
  assert.deepEqual(findMatches([row('k3', 'user', 'x')], '   '), []);
});

test('a note MoPilot wrote into the chat is not a prompt of yours', () => {
  const note = '<task-notification><summary>needle finished</summary></task-notification>';
  assert.deepEqual(findMatches([row('n', 'user', note)], 'needle'), []);
});

test('the current match is found again by its row and place, or not at all', () => {
  const found = findMatches([row('k', 'user', 'aa aa')], 'aa');
  assert.equal(matchIndex(found, { key: 'k', ordinal: 1 }), 1);
  assert.equal(matchIndex(found, { key: 'k', ordinal: 2 }), -1);
  assert.equal(matchIndex(found, null), -1);
});
