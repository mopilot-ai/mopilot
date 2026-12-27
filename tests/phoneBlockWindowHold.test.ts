// A block window that loses its first block keeps its place (#5686): when the first mounted block is replaced or folded into a run, the window starts at the next block that was there, so the blocks above a reader stay mounted in place, and only a window with nothing left of what it showed starts again from the end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
await import('./support/phone/component-kit');
const windowPath = '../mobile/src/remote/useBlockWindow';
const { windowStart, blockKey } = await import(windowPath);
const WINDOW = 120;

const row = (key: string) => ({ type: 'row', row: { key, role: 'user', text: key } });
const blocks = (keys: string[]) => keys.map(row) as any[];
const names = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `k${from + i}`);

test('a window whose first block is gone starts at the next block that was there, not at the end', () => {
  const was = names(300);
  const before = windowStart(blocks(was), null, WINDOW);
  assert.equal(before.from, 300 - WINDOW);
  const anchor = before.anchor;
  assert.equal(anchor, 'k180');
  // k180 and k181 fold into one run, which is a new key; everything else is as it was
  const now = ['k0', ...names(179, 1), 'run:a', ...names(118, 182)];
  const kept = windowStart(blocks(now), anchor, WINDOW, blocks(was));
  assert.equal(kept.anchor, 'k182', 'the first surviving block after the gone one');
  assert.equal(blockKey(blocks(now)[kept.from]), 'k182', 'and the window starts there, so the rows above the reader stay where they are');
  assert.notEqual(kept.from, Math.max(0, now.length - WINDOW), 'not from the end');
});

test('a window with nothing left of what it showed starts again from the end, as before, and so does one that never knew its blocks', () => {
  const was = names(300);
  const anchor = windowStart(blocks(was), null, WINDOW).anchor;
  const replaced = names(300, 1000);
  assert.equal(windowStart(blocks(replaced), anchor, WINDOW, blocks(was)).from, 300 - WINDOW);
  assert.equal(windowStart(blocks(replaced), anchor, WINDOW).from, 300 - WINDOW, 'no keys known: from the end');
  // the gone block was the last one known: nothing after it to hold on to
  assert.equal(windowStart(blocks(names(200)), 'k300', WINDOW, blocks([...was, 'k300'])).from, 200 - WINDOW);
});

test('a tail whose own blocks are all gone starts behind the newest block the pages above it still have, and waits there while nothing has followed', () => {
  const was = names(300);
  // the tail starts at k290, pages are mounted from k270 on; the computer takes back everything from k286 on
  const cut = names(286);
  const waiting = windowStart(blocks(cut), 'k290', 4, blocks(was), 270);
  assert.deepEqual(
    waiting,
    { from: 286, anchor: { behind: 'k285' } },
    'nothing follows yet: the tail is empty and no page gives a row back',
  );
  // nothing new, then the first row that follows starts the tail, and the tail is a normal one from there
  assert.deepEqual(windowStart(blocks(cut), waiting.anchor, 4, blocks(cut), 270), waiting);
  const followed = windowStart(blocks([...cut, 'n1', 'n2']), waiting.anchor, 4, blocks(cut), 270);
  assert.deepEqual(followed, { from: 286, anchor: 'n1' });
  assert.deepEqual(windowStart(blocks([...cut, 'n1', 'n2', 'n3']), followed.anchor, 4, blocks([...cut, 'n1', 'n2']), 270), followed);
  // the block it waited behind goes too: behind the next one up; with the rows replaced in one read the same without a wait
  assert.deepEqual(windowStart(blocks(names(280)), waiting.anchor, 4, blocks(cut), 270), { from: 280, anchor: { behind: 'k279' } });
  assert.deepEqual(windowStart(blocks([...cut, 'n1']), 'k290', 4, blocks(was), 270), { from: 286, anchor: 'n1' });
  // no mounted row is left (the rows above the first page were never mounted): from the end
  assert.deepEqual(windowStart(blocks([...names(200), 'n1']), 'k290', 4, blocks(was), 270), { from: 197, anchor: 'k197' });
});
