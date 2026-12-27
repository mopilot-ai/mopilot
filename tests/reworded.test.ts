// Changing the words of a waiting message that goes out with more than its words.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withSelections } from '../shared/selections.mjs';
import { reworded, wordsIn } from '../mobile/src/presentation/reworded.ts';

const NOTE = { text: 'The reply said this', annotation: 'Shorter' };

test('the words change and what the app put around them stays', () => {
  assert.equal(wordsIn(withSelections('Tidy this up', [NOTE])), 'Tidy this up');
  assert.equal(reworded(withSelections('Tidy this up', [NOTE]), 'Tidy that up'), withSelections('Tidy that up', [NOTE]));
  assert.equal(reworded('  just words\n', 'other words'), 'other words', 'a message of words alone is those words');
});

test('a message of quotes alone gets its first words after them; one whose words are not in it as they are read cannot be changed', () => {
  const quotes = withSelections('', [NOTE]);
  assert.equal(wordsIn(quotes), '');
  assert.equal(wordsIn(reworded(quotes, 'Do it')!), 'Do it');
  const answers = [
    { question: 'Which colour?', answer: 'Blue' },
    { question: 'Which size?', answer: 'Large' },
  ];
  const reply = `<send_user_message_question_reply>\n${JSON.stringify(answers)}\n</send_user_message_question_reply>`;
  assert.equal(reworded(reply, 'Red'), null, wordsIn(reply));
});
