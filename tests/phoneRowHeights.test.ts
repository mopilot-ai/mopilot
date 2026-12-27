// A block's height is guessed from its words so the first commit of a chat mounts about a screen and a half and a page is about three quarters of one, with no measuring (list-pages 3.2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
const heightsPath = '../mobile/src/presentation/rowHeights';
const { estimateRow, estimateBlock, blocksWithin, LINE, CODE_LINE, GAP } = await import(heightsPath);

const row = (text: string, extra: object = {}) => ({ key: 'k', role: 'assistant', text, ...extra }) as any;
const block = (text: string, extra: object = {}) => ({ type: 'row', row: row(text, extra) }) as any;

test('a message is as tall as its wrapped lines, and a longer text is taller', () => {
  const one = estimateRow(row('hi'), 390);
  const wrapped = estimateRow(row('word '.repeat(100)), 390);
  const broken = estimateRow(row('a\nb\nc'), 390);
  assert.ok(wrapped > one + 5 * LINE, 'a long paragraph wraps');
  assert.equal(broken - one, 2 * LINE, 'each line break is a line');
  assert.ok(estimateRow(row('word '.repeat(100)), 1000) < wrapped, 'a wider list wraps less');
  assert.equal(estimateRow(row(undefined as never), 390), one, 'no words is one line');
});

test('code lines and table rows are counted by their own height, and a fence counts its own lines', () => {
  const prose = estimateRow(row('a\nb\nc\nd'), 390);
  const code = estimateRow(row('```\na\nb\n```'), 390);
  assert.equal(code - estimateRow(row(''), 390), 4 * CODE_LINE - LINE, 'two fences and two lines of code, instead of the one empty line');
  assert.ok(code < prose);
  const table = estimateRow(row('| a | b |\n| - | - |\n| 1 | 2 |'), 390);
  assert.ok(table > estimateRow(row(''), 390) + 3 * CODE_LINE, 'a table row is a little taller than a code line');
});

test('pictures add a block each, and anything that is not a message is one line of step', () => {
  const plain = estimateRow(row('x'), 390);
  assert.ok(estimateRow(row('x', { pictures: ['a'], images: 2 }), 390) > plain + 500);
  const step = estimateRow(row('Ran ls', { role: 'step' }), 390);
  assert.ok(step < plain + 30 && step > 0);
  assert.ok(estimateRow(row('', { role: 'step', pictures: ['p'] }), 390) > step + 200);
  assert.equal(
    estimateBlock({ type: 'run', key: 'r', steps: [], summary: '', running: false }, 390),
    step,
    'a folded run is one step line',
  );
  assert.equal(estimateBlock(block('hi'), 390), estimateRow(row('hi'), 390));
});

test('blocksWithin counts from the end up to a budget, never fewer than asked and never more than there are', () => {
  const blocks = Array.from({ length: 50 }, () => block('hi'));
  const each = estimateRow(row('hi'), 390) + GAP;
  assert.equal(blocksWithin(blocks, each * 10, 390), 10);
  assert.equal(blocksWithin(blocks, 1, 390, 3), 3, 'at least what was asked');
  assert.equal(blocksWithin(blocks, 1e9, 390), 50, 'at most all');
  assert.equal(blocksWithin(blocks, each * 10, 390, 1, 20), 10, 'ending before block 20');
  assert.equal(blocksWithin(blocks, 1e9, 390, 1, 4), 4);
  assert.equal(blocksWithin([], 100, 390, 3), 0);
});
