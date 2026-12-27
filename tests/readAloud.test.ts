import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sentences, spokenLang } from '../src/lib/readAloudText';

test('sentences end at their own marks, long ones are cut, addresses go', () => {
  assert.deepEqual(
    sentences('One. Two!  See https://x.example/a now?'),
    ['One. ', 'Two! ', 'See now?'].map((s) => s.trim()),
  );
  assert.deepEqual(sentences('\u4f60\u597d\u3002\u518d\u89c1\u3002'), ['\u4f60\u597d\u3002', '\u518d\u89c1\u3002']);
  const long = `${'word, '.repeat(60)}end.`;
  assert.ok(sentences(long).length > 1 && sentences(long).every((s) => s.length <= 160));
  assert.deepEqual(
    sentences('x'.repeat(200)).map((s) => s.length),
    [160, 40],
  );
  assert.deepEqual(
    sentences('\u5b57'.repeat(70)).map((s) => s.length),
    [60, 10],
  );
  assert.deepEqual(sentences(''), []);
  assert.equal(spokenLang('\u304b'), 'ja-JP');
  assert.equal(spokenLang('\u4f60'), 'zh-CN');
  assert.equal(spokenLang('hi'), null);
});

test('words written right after an address are read', () => {
  assert.deepEqual(sentences('\u8bf7\u8bbf\u95ee https://github.com\u67e5\u770b\u8be6\u60c5\u3002'), [
    '\u8bf7\u8bbf\u95ee \u67e5\u770b\u8be6\u60c5\u3002',
  ]);
  assert.deepEqual(sentences('\u6253\u5f00 www.example.com\u770b\u770b'), ['\u6253\u5f00 \u770b\u770b']);
  assert.deepEqual(sentences('See https://x.example\uac00'), ['See \uac00']);
});
