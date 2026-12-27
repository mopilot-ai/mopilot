// plainLine: one line of plain words from Markdown text (a worker's report on its card).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainLine } from '../src/lib/plainLine.ts';

test('the marks go and the words stay', () => {
  assert.equal(plainLine(''), '');
  assert.equal(plainLine('Fixed `foo()` in **bar.ts** and _baz_'), 'Fixed foo() in bar.ts and baz');
  assert.equal(plainLine('# Done\n\nChanged [the docs](https://x.test/a) and ![chart](a.png)'), 'Done Changed the docs and chart');
  assert.equal(plainLine('- one\n- two\n\n> quoted'), 'one two quoted');
  assert.equal(plainLine('line one  \nline two'), 'line one line two');
  assert.equal(plainLine('![](a.png) ok'), 'ok');
  assert.equal(plainLine('see #123 and snake_case_name'), 'see #123 and snake_case_name');
  assert.equal(plainLine('one\n\n---\n\ntwo'), 'one two');
  assert.equal(plainLine('```\nnpm test\n```'), 'npm test');
});

test('inline HTML keeps its words', () => {
  assert.equal(plainLine('Fix <Foo> rendering'), 'Fix <Foo> rendering');
  assert.equal(plainLine('<div>\n\nDone'), '<div> Done');
});
