import { test } from 'node:test';
import assert from 'node:assert/strict';
import { questionParts, plainQuestion } from '../src/lib/questionText';

test('inline marks are read, blocks stay as written', () => {
  assert.deepEqual(questionParts('Run `a b` **now** _or_ ~~never~~ [docs](https://x.example)'), [
    'Run ',
    { code: 'a b' },
    ' ',
    { mark: 'strong', parts: ['now'] },
    ' ',
    { mark: 'em', parts: ['or'] },
    ' ',
    { mark: 'del', parts: ['never'] },
    ' ',
    'docs',
  ]);
  for (const text of ['1. Yes', '# Title', '- item', '> quote', '| a | b |', '```sh', 'a <b>x</b>', ''])
    assert.equal(plainQuestion(text), text);
  assert.equal(plainQuestion('**`x`** ![chart](a.png)\n__two__'), 'x chart\ntwo');
});
