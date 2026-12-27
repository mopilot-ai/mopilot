// The numbers every renderer of a reply shares: a list item's mark and indent, a task's box, and how a table's columns share the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdown } from '../shared/markdownParse.mjs';
import { gapAfter, markIndent, markOf, taskOf } from '../mobile/src/presentation/replyLayout';
import { COLUMN_GAP, COLUMN_MAX, COLUMN_MIN, columnWidths, textWidth } from '../mobile/src/presentation/tableColumns';

const listOf = (markdown: string) => (parseMarkdown(markdown) as any).children[0];
const sum = (widths: number[]) => widths.reduce((total, w) => total + w, 0);
/** The page of an iPhone 13 Pro Max inside its margins, and the table's text size. */
const ROOM = 396;
const SIZE = 15;

test('the space under a heading is smaller than the space between other blocks', () => {
  assert.ok(gapAfter('heading') < gapAfter('paragraph'));
  assert.equal(gapAfter('list'), gapAfter('code'));
});

test('a number’s room follows its digits, a bullet’s is the smallest, and a list counts from where it starts', () => {
  const list = listOf('9. nine\n10. ten');
  assert.deepEqual([markOf(list, 0), markOf(list, 1)], ['9.', '10.']);
  assert.ok(markIndent('•') < markIndent('9.'));
  assert.equal(markIndent('10.') - markIndent('9.'), markIndent('100.') - markIndent('10.'));
  assert.equal(markOf(listOf('- a'), 0), '•');
});

test('a task gives its state and its words without the brackets; its tree is not changed, and other items are no task', () => {
  const item = listOf('- [x] done **now**\n\n  more').children[0];
  const task = taskOf(item as any)!;
  assert.equal(task.ticked, true);
  assert.equal((task.children[0] as any).children[0].value, 'done ');
  assert.equal((task.children[0] as any).children.length, 2, 'the rest of the line stays');
  assert.equal(task.children.length, 2, 'and the item’s other paragraphs');
  assert.equal(item.children[0].children[0].value, '[x] done ', 'the parsed tree is the parser’s');
  assert.equal(taskOf(listOf('- [ ] open').children[0])!.ticked, false);
  for (const other of ['- plain', '- [x]', '- [link](https://a.io)', '- `[x] code`', '- ```\n  [x] a\n  ```', '-'])
    assert.equal(taskOf(listOf(other).children[0]), null, other);
  // an item, or its first paragraph, with nothing in it yet
  assert.equal(taskOf({ type: 'listItem' } as any), null);
  assert.equal(taskOf({ type: 'listItem', children: [{ type: 'paragraph' }] } as any), null);
});

test('a full-width character is as wide as the text size, a Latin one about half of it, an emoji full', () => {
  assert.equal(textWidth('中文', SIZE), 2 * SIZE);
  assert.equal(textWidth('🚀', SIZE), SIZE);
  assert.ok(textWidth('ab', SIZE) < 1.3 * SIZE);
  assert.ok(textWidth('il', SIZE) < textWidth('ab', SIZE) && textWidth('ab', SIZE) < textWidth('AB', SIZE));
});

test('a table that fits is as wide as its words, no column narrower than the least', () => {
  const widths = columnWidths(
    [
      ['Cart', 'Before', 'After'],
      ['3 items, 15%', '$41.99', '$42.00'],
    ],
    ROOM,
    SIZE,
  );
  assert.ok(sum(widths) <= ROOM);
  assert.ok(widths[0] >= textWidth('3 items, 15%', SIZE) + COLUMN_GAP, 'its longest words on one line');
  assert.deepEqual(widths.slice(1), [COLUMN_MIN, COLUMN_MIN]);
});

test('a table that is too wide by some words is narrowed to fit the page: its long cells wrap, its short ones do not', () => {
  const rows = [
    ['办法', '花费', '说明'],
    ['推荐：换 LG LMC2075ST + MK2030NST 嵌入框', '约 $259 + $259 ≈ $520', '外观和现在这台一样，官方配套。'],
    ['Bosch 500 HMB50152UC（原生嵌入式）', '$999', '不用嵌入框，最整齐'],
  ];
  const widths = columnWidths(rows, ROOM, SIZE);
  assert.ok(sum(widths) <= ROOM && sum(widths) > ROOM - rows[0].length, `fits and uses the page: ${widths}`);
  for (const [c, width] of widths.entries())
    for (const row of rows) assert.ok(textWidth(row[c], SIZE) / (width - COLUMN_GAP) <= 3, `${row[c]} on three lines at most`);
  assert.ok(widths[0] - COLUMN_GAP >= textWidth('MK2030NST', SIZE), 'a word is not cut');
});

test('a table that cannot fit keeps readable columns and scrolls: a long cell stops at the widest, a short row has no cells to measure', () => {
  const many = Array.from({ length: 8 }, (_, i) => `column ${i}`);
  assert.ok(sum(columnWidths([many, many], ROOM, SIZE)) > ROOM);
  const long = columnWidths([['a', 'b', 'c'], ['很长'.repeat(60)], ['1', '2', '3']], ROOM, SIZE);
  assert.deepEqual(long, [COLUMN_MAX, COLUMN_MIN, COLUMN_MIN]);
  const path = columnWidths(
    [
      ['file', 'x'],
      ['a/very/long/path/that/no/line/can/break/in/the/middle/of/it.ts', '1'],
    ],
    ROOM,
    SIZE,
  );
  assert.ok(path[0] >= COLUMN_MAX, 'a word longer than a column takes the widest one');
});

test('larger text widens the columns until the table has to scroll', () => {
  const rows = [
    ['Cart', 'Before', 'After'],
    ['3 items, 15% off', '$41.99 today', '$42.00 then'],
  ];
  assert.ok(sum(columnWidths(rows, ROOM, SIZE)) <= ROOM);
  assert.ok(sum(columnWidths(rows, ROOM, SIZE * 3)) > ROOM);
});
