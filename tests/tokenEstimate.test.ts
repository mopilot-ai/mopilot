// shared/tokenEstimate.mjs: what a text costs a model's context in any language, in thirds of a token so that parts add up exactly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weight, estimateTokens, prefixLengthWithin } from '../shared/tokenEstimate.mjs';

test('a Chinese, Japanese, Korean or emoji character is a token, any other unit a third of one', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('abc'), 1);
  assert.equal(estimateTokens('abcd'), 2);
  assert.equal(estimateTokens('你好世界'), 4);
  assert.equal(estimateTokens('こんにちは'), 5);
  assert.equal(estimateTokens('안녕하세요'), 5);
  assert.equal(estimateTokens('😀😀'), 2, 'an emoji is two units and one token');
  assert.equal(estimateTokens('喝茶 tea'), 4);
  assert.equal(weight('喝茶 tea'), 10);
});

test('parts add up: the weight of a joined text is the sum of its parts', () => {
  const parts = ['你好 hello', 'x'.repeat(10), '😀 ok', '한국어'];
  assert.equal(weight(parts.join('\n\n')), parts.reduce((n, p) => n + weight(p), 0) + 2 * (parts.length - 1));
});

test('a prefix within a weight ends between characters, never inside a pair', () => {
  assert.equal(prefixLengthWithin('abcdef', 4), 4);
  assert.equal(prefixLengthWithin('abc', 100), 3);
  assert.equal(prefixLengthWithin('你好世界', 7), 2, 'two characters weigh 6, a third would be 9');
  assert.equal(prefixLengthWithin('😀😀😀', 7), 4, 'two emoji, four units');
  assert.equal(prefixLengthWithin('', 5), 0);
  assert.equal(prefixLengthWithin('abc', 0), 0);
  // an emoji with 1 weight left is not cut in half
  assert.equal(prefixLengthWithin('a😀', 2), 1);
});

test('a text is read once: a million characters weighs in one pass', () => {
  const text = '你好 world '.repeat(100_000);
  const t = performance.now();
  assert.equal(estimateTokens(text), Math.ceil(weight(text) / 3));
  const cut = text.slice(0, prefixLengthWithin(text, 1_000));
  assert.ok(weight(cut) <= 1_000 && weight(cut) > 980);
  assert.ok(performance.now() - t < 5_000);
});
