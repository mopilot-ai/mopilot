// Find in a terminal over xterm's own buffer: wrapped words, wide letters, match case, the cap, and the mark kept in place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createTerminalFind, searchBuffer, RESEARCH_MS, type TermCount } from '../src/lib/terminalSearch.ts';

const { Terminal } = (await import('@xterm/xterm')).default ?? (await import('@xterm/xterm'));

/** xterm itself, not on a page: its buffer, wrapping, wide letters, trimming and markers are the real ones. */
async function terminal(text = '', opts: { cols?: number; rows?: number; scrollback?: number } = {}) {
  const term = new Terminal({ cols: 20, rows: 5, scrollback: 100, allowProposedApi: true, ...opts });
  const write = (s: string) => new Promise<void>((done) => term.write(s, done));
  if (text) await write(text);
  return { term, write };
}
const places = (term: any, query: string, matchCase = false) =>
  searchBuffer(term.buffer.active, query, matchCase).matches.map((m) => [m.row, m.col, m.cells]);

test('a word broken over two rows is found once, with the cells it covers in both', async () => {
  const { term } = await terminal('abcdefg needle', { cols: 10 });
  assert.deepEqual(places(term, 'needle'), [[0, 8, 6]]);
  assert.deepEqual(places(term, 'needles'), []);
  assert.deepEqual(places(term, ''), []);
});

test('Chinese text counts two cells a letter, also when one does not fit at the end of a row', async () => {
  const { term } = await terminal('ab 中文字\r\nabcdefghi终端查找', { cols: 10 });
  assert.deepEqual(places(term, '文字'), [[0, 5, 4]]);
  // 'i' is in column 8: the next letter leaves column 9 empty and starts the next row
  assert.deepEqual(places(term, 'i终端'), [[1, 8, 6]]);
});

test('case is folded unless match case is on, and every match of a line is counted', async () => {
  const { term } = await terminal('Ab ab AB\r\nİ x');
  assert.equal(places(term, 'ab').length, 3);
  assert.deepEqual(places(term, 'AB', true), [[0, 6, 2]]);
  assert.deepEqual(places(term, 'x'), [[1, 2, 1]]);
});

test('past the cap the newest matches are kept and more is said', async () => {
  const { term } = await terminal('a a a\r\na a');
  const out = searchBuffer(term.buffer.active, 'a', false, 3);
  assert.equal(out.more, true);
  assert.deepEqual(
    out.matches.map((m) => [m.row, m.col]),
    [
      [0, 4],
      [1, 0],
      [1, 2],
    ],
  );
});

test('a line that cannot be read is skipped', () => {
  assert.deepEqual(searchBuffer({ length: 2, getLine: () => undefined }, 'a', false).matches, []);
});

const numbered = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i}\r\n`).join('');

async function finding(text: string, opts = {}) {
  const t = await terminal(text, opts);
  // xterm draws a selection only on a page: what it was asked to select is recorded instead
  let selected: [number, number, number] | null = null;
  t.term.select = (col, row, length) => void (selected = [col, row, length]);
  t.term.clearSelection = () => void (selected = null);
  const counts: (TermCount | null)[] = [];
  const find = createTerminalFind(t.term as any, (c) => counts.push(c));
  const said = () => {
    const c = counts.at(-1);
    return c ? `${c.active} of ${c.total}` : null;
  };
  const marked = () => {
    if (!selected) return null;
    const [col, row, length] = selected;
    const text = [row, row + 1].map((y) => t.term.buffer.active.getLine(y)?.translateToString(false) ?? '').join('');
    return [row, text.slice(col, col + length)];
  };
  // real time: xterm's own write queue runs on timers
  const after = () => new Promise<void>((done) => setTimeout(done, RESEARCH_MS + 60));
  return { ...t, find, said, marked, after };
}

test('next and previous wrap round, mark the match and bring it into view', async () => {
  const f = await finding(numbered(1, 30));
  f.find.step(true);
  f.find.open();
  f.find.open();
  f.find.search('line 1');
  // 1 and 10 to 19; the first from the top of what is in view (lines 27 to 30) is none, so the last
  assert.equal(f.said(), '11 of 11');
  assert.deepEqual(f.marked(), [18, 'line 1']);
  assert.ok(f.term.buffer.active.viewportY <= 18 && f.term.buffer.active.viewportY + 5 > 18);
  f.find.step(true);
  assert.equal(f.said(), '1 of 11');
  assert.deepEqual(f.marked(), [0, 'line 1']);
  f.find.step(false);
  assert.equal(f.said(), '11 of 11');
  f.find.search('nothing');
  assert.equal(f.said(), '0 of 0');
  f.find.step(true);
  assert.equal(f.marked(), null);
  f.find.search('');
  assert.equal(f.said(), null);
  f.find.step(true);
  f.find.setMatchCase(true);
  assert.equal(f.find.matchCase, true);
  f.find.search('LINE');
  assert.equal(f.said(), '0 of 0');
});

test('a step with a term that is nowhere, or with none, changes nothing', async () => {
  const { find, said, marked } = await finding(numbered(1, 3));
  find.open();
  find.search('zebra');
  assert.equal(said(), '0 of 0');
  find.step(true);
  find.step(false);
  assert.equal(said(), '0 of 0');
  assert.equal(marked(), null);
  find.search('');
  find.step(true);
  assert.equal(said(), null);
  find.close();
});

test('new output updates the count once per burst and moves neither the mark nor the view', async () => {
  const f = await finding(numbered(1, 30), { scrollback: 30 });
  f.find.open();
  f.find.search('line 2');
  while (f.said() !== '2 of 11') f.find.step(true);
  const view = () => f.term.buffer.active.getLine(f.term.buffer.active.viewportY)!.translateToString(true);
  const before = view();
  await f.write('line 200\r\n');
  await f.write('line 201\r\n');
  assert.equal(f.said(), '2 of 11');
  await f.after();
  assert.equal(f.said(), '2 of 13');
  assert.equal(view(), before);
  // old lines dropped off the top: the mark's line moved up and is still the current one
  await f.write(numbered(31, 36));
  await f.after();
  assert.equal(f.said(), '1 of 12');
  // and once it is dropped itself, another is current: the count never reads 0 of some
  await f.write(numbered(37, 58));
  await f.after();
  assert.match(f.said()!, /^[1-5] of 5$/);
  assert.equal(f.marked()![1], 'line 2');
  f.find.step(false);
  assert.equal(f.marked()![1], 'line 2');
});

test('a step reads output that is still waiting first', async () => {
  const f = await finding('aa\r\n');
  f.find.open();
  f.find.search('aa');
  await f.write('aa\r\n');
  f.find.step(true);
  assert.equal(f.said(), '2 of 2');
});

test('a narrower pane keeps the current match by its order; clearing and resetting drop the mark', async () => {
  const f = await finding('one needle\r\ntwo needle\r\n');
  f.find.open();
  f.find.search('needle');
  f.find.step(true);
  assert.equal(f.said(), '2 of 2');
  f.term.resize(8, 5);
  await f.after();
  assert.equal(f.said(), '2 of 2');
  assert.equal(f.marked()![1], 'needle');
  f.term.clear();
  f.find.cleared();
  assert.match(f.said()!, /^0 of /);
  assert.equal(f.marked(), null);
  await f.write('needle\r\n');
  await f.after();
  f.find.step(true);
  await f.write('\x1bc');
  await f.after();
  assert.equal(f.said(), '0 of 0');
  assert.equal(f.marked(), null);
});

test("a full-screen program's screen has no markers: the match is held by its row", async () => {
  const f = await finding('\x1b[?1049hfind me');
  f.term.registerMarker = () => undefined as any;
  f.find.open();
  f.find.search('me');
  await f.write('\r\nme too');
  await f.after();
  assert.equal(f.said(), '1 of 2');
});

test('closing clears the mark and stops listening; the term is kept for the next time', async () => {
  const f = await finding('word\r\n');
  f.find.cleared();
  f.find.open();
  f.find.search('word');
  await f.write('word\r\n');
  f.term.resize(10, 5);
  f.find.close();
  assert.equal(f.marked(), null);
  const said = f.said();
  await f.write('word\r\n');
  await f.after();
  assert.equal(f.said(), said);
  f.find.open();
  assert.equal(f.said(), '1 of 3');
  f.find.dispose();
});

/** The decorations standing now, as [line, column, cells]. */
function decorations(term: InstanceType<typeof Terminal>) {
  const live = new Set<{ marker: { line: number }; x: number; width: number }>();
  term.registerDecoration = ((options: any) => {
    live.add(options);
    return { dispose: () => void live.delete(options) };
  }) as any;
  return () => [...live].map((d) => [d.marker.line, d.x, d.width]);
}

test('the mark is drawn apart from the selection, on every row it wraps over, and goes with the find', async () => {
  const f = await finding('abcdefg needle\r\nneedle', { cols: 10 });
  const drawn = decorations(f.term);
  f.find.open();
  f.find.search('needle');
  assert.deepEqual(drawn(), [
    [0, 8, 2],
    [1, 0, 4],
  ]);
  // a key typed in the shell clears xterm's selection
  f.term.clearSelection();
  await f.write('x');
  await f.after();
  assert.equal(drawn().length, 2);
  f.find.step(true);
  assert.deepEqual(drawn(), [[2, 0, 6]]);
  f.find.close();
  assert.deepEqual(drawn(), []);
});

test('matches that first arrive with output, or follow a clear, get a current one without moving the view', async () => {
  const f = await finding(numbered(1, 30));
  const drawn = decorations(f.term);
  f.find.open();
  f.find.search('error');
  assert.equal(f.said(), '0 of 0');
  f.term.scrollToLine(3);
  await f.write('error one\r\n');
  await f.after();
  assert.equal(f.said(), '1 of 1');
  assert.equal(drawn().length, 1);
  assert.equal(f.term.buffer.active.viewportY, 3);
  // a selection of the person's own is not taken over
  f.find.search('warn');
  f.term.hasSelection = () => true;
  let taken = 0;
  f.term.select = () => void taken++;
  await f.write('warn\r\n');
  await f.after();
  assert.equal(f.said(), '1 of 1');
  assert.equal(taken, 0);
  // Clear keeps the cursor's line: a match there stays current
  await f.write('warn');
  f.term.clear();
  f.find.cleared();
  assert.equal(f.said(), '1 of 1');
});
