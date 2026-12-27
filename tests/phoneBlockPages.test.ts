// The blocks a chat mounts are a tail (direct children of the list) and pages of older blocks above it, named by their first block; rows that join above the pages, or a page that does not change, give the list the same arrays (list-pages 3.1, 3.2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot } from './support/phone/component-kit';
const windowPath = '../mobile/src/remote/useBlockWindow';
const heightsPath = '../mobile/src/presentation/rowHeights';
const { useBlockWindow, pageAt, blockKey, FIRST_SCREENS, PAGE_SCREENS, FIRST_LEAST } = await import(windowPath);
const { blocksWithin } = await import(heightsPath);

// the test phone is 390 x 800 points; a block here is one short line
const row = (key: string, text = key) => ({ type: 'row', row: { key, role: 'assistant', text } }) as any;
const blocksOf = (from: number, n: number) => Array.from({ length: n }, (_, i) => row(`k${from + i}`));
const TAIL = blocksWithin(blocksOf(0, 500), 800 * FIRST_SCREENS, 390, FIRST_LEAST);
const PAGE = blocksWithin(blocksOf(0, 500), 800 * PAGE_SCREENS, 390, 1);

type Out = ReturnType<typeof useBlockWindow>;
async function window(blocks: any[], reset = 'c', hold = false, trim = false, joins = true) {
  const out: { now: Out } = { now: null as never };
  const Probe = (p: { blocks: any[]; reset: string; hold: boolean; trim: boolean; joins: boolean }) => {
    out.now = useBlockWindow(p.blocks, p.reset, p.hold, p.trim, p.joins);
    return null;
  };
  const root = createRoot(document.createElement('div'));
  const render = (next: Partial<{ blocks: any[]; reset: string; hold: boolean; trim: boolean; joins: boolean }>) =>
    act(async () => root.render(createElement(Probe, { blocks, reset, hold, trim, joins, ...next })));
  await render({});
  return { out, render, done: () => act(async () => root.unmount()) };
}

test('a chat opens with its tail alone, and a page is one step of held blocks above what is mounted', async () => {
  const blocks = blocksOf(0, 500);
  const w = await window(blocks);
  assert.equal(w.out.now.tail.length, TAIL);
  assert.deepEqual(w.out.now.pages, []);
  assert.equal(w.out.now.hidden, 500 - TAIL);
  assert.equal(w.out.now.heldRows, 500 - TAIL);
  await act(async () => w.out.now.reveal());
  const [page] = w.out.now.pages;
  assert.equal(page.blocks.length, PAGE);
  assert.equal(page.key, blockKey(blocks[500 - TAIL - PAGE]), 'a page is named by its first block');
  assert.equal(w.out.now.hidden, 500 - TAIL - PAGE);
  assert.equal(w.out.now.shown.length, TAIL + PAGE, 'the mounted blocks, pages then tail');
  assert.equal(w.out.now.shown.at(-1), w.out.now.tail.at(-1));
  await act(async () => w.out.now.reveal());
  assert.equal(w.out.now.pages.length, 2);
  assert.equal(w.out.now.pages[0].blocks.at(-1), blocks[500 - TAIL - PAGE - 1], 'the newer page is the first one revealed');
  await w.done();
});

test('revealing with everything mounted does nothing, and a short chat has no pages at all', async () => {
  const w = await window(blocksOf(0, 5));
  assert.equal(w.out.now.hidden, 0);
  await act(async () => w.out.now.reveal());
  assert.deepEqual(w.out.now.pages, []);
  assert.equal(w.out.now.shown.length, 5);
  assert.equal(w.out.now.shown, w.out.now.shown, 'the whole list when nothing is held');
  await w.done();
});

test('rows that join above the pages, or blocks rebuilt with the same words, give the list the same arrays', async () => {
  const w = await window(blocksOf(100, 400));
  await act(async () => w.out.now.reveal());
  const before = w.out.now;
  // a page of the computer's older rows joins above the oldest page, and every block is a new object
  await w.render({ blocks: [...blocksOf(0, 100), ...blocksOf(100, 400)].map((b) => structuredClone(b)) });
  assert.equal(w.out.now.hidden, before.hidden + 100, 'the joined rows are held');
  assert.equal(w.out.now.shown, before.shown);
  assert.equal(w.out.now.tail, before.tail);
  assert.equal(w.out.now.pages[0], before.pages[0], 'the page is the same object: nothing to draw');
  // a row in the tail changes its words: the tail is new, the page is not
  const changed = [...blocksOf(0, 100), ...blocksOf(100, 400)];
  changed[499] = row('k499', 'edited');
  await w.render({ blocks: changed });
  assert.notEqual(w.out.now.tail, before.tail);
  assert.equal(w.out.now.pages[0], before.pages[0]);
  // a row inside the page changes: that page is new, the other arrays are not
  const inPage = [...changed];
  const at = inPage.findIndex((b) => blockKey(b) === before.pages[0].blocks[1].row.key);
  inPage[at] = row(blockKey(inPage[at]), 'edited too');
  await w.render({ blocks: inPage });
  assert.notEqual(w.out.now.pages[0], before.pages[0]);
  await w.done();
});

test('a page whose first block is replaced starts at the next block it had, so every block stays mounted and in order', async () => {
  const blocks = blocksOf(0, 500);
  const w = await window(blocks);
  await act(async () => w.out.now.reveal());
  await act(async () => w.out.now.reveal());
  const [older, newer] = w.out.now.pages;
  // the first block of the newer page is replaced (its key is nowhere)
  const next = blocks.map((b) => (blockKey(b) === newer.key ? row('replaced') : b));
  await w.render({ blocks: next });
  assert.equal(w.out.now.pages.length, 2);
  assert.equal(w.out.now.pages[0].key, older.key);
  assert.equal(w.out.now.pages[0].blocks.length, older.blocks.length + 1, 'the replacement is in the page above');
  assert.equal(w.out.now.pages[1].key, newer.key, 'the page keeps its key');
  assert.equal(w.out.now.pages[1].blocks.length, newer.blocks.length - 1);
  assert.deepEqual(w.out.now.shown.map(blockKey), next.slice(500 - w.out.now.shown.length).map(blockKey));
  await w.done();
});

test('a row above the mounted blocks mounts pages down from it, none bigger than a page; one that is mounted, a step or unknown mounts nothing', async () => {
  const blocks = blocksOf(0, 500);
  const w = await window(blocks);
  await act(async () => w.out.now.revealRow('k100'));
  const { pages } = w.out.now;
  assert.ok(pages.length > 1, 'a stretch that long is several pages');
  assert.equal(pages[0].key, 'k100', 'the oldest starts at the row');
  assert.ok(pages.every((page: any) => page.blocks.length <= PAGE));
  assert.equal(w.out.now.hidden, 100);
  assert.equal(w.out.now.shown.length, 500 - 100);
  await act(async () => w.out.now.revealRow('k400'));
  await act(async () => w.out.now.revealRow('nowhere'));
  assert.equal(w.out.now.pages.length, pages.length);
  const run = { type: 'run', key: 's0', steps: [{ key: 's0' }, { key: 's1' }], summary: 'Ran', running: false } as any;
  await w.render({ blocks: [run, ...blocksOf(0, 500)] });
  assert.equal(w.out.now.heldRows, 101 + 1, 'a run counts its steps among the rows held');
  await act(async () => w.out.now.revealRow('s0'));
  assert.equal(w.out.now.pages.length, pages.length, 'a run is not a row to find');
  assert.equal(
    w.out.now.pageOf('k150'),
    pages.find((p: any) => p.blocks.some((b: any) => b.row.key === 'k150')).key,
    'the page a mounted row is in',
  );
  assert.equal(w.out.now.pageOf('k50'), undefined, 'a row that is not mounted is in none');
  await w.done();
});

const step = (key: string) => ({ type: 'row', row: { key, role: 'tool', text: key } }) as any;
const runOf = (...keys: string[]) =>
  ({
    type: 'run',
    key: keys[0],
    steps: keys.map((key) => ({ key })),
    summary: 'Ran',
    running: false,
  }) as any;

test('the oldest page keeps its rows and its key when older steps join its lone step into a run', async () => {
  const w = await window([step('S'), ...blocksOf(0, 200)]);
  while (w.out.now.hidden > 0) await act(async () => w.out.now.reveal());
  const oldest = w.out.now.pages[0];
  assert.equal(oldest.key, 'S');
  const mountedRows = w.out.now.shown.length;
  // a page of older rows ends in step R, which folds with S into one run, so the page starts at a block with another key
  await w.render({ blocks: [row('a0'), runOf('R', 'S'), ...blocksOf(0, 200)] });
  assert.equal(w.out.now.pages[0].key, 'S', 'the same page: React does not mount it again');
  assert.equal(w.out.now.pages[0].blocks[0].type, 'run');
  assert.equal(w.out.now.shown.length, mountedRows, 'every row that was mounted still is');
  assert.equal(w.out.now.hidden, 1);
  await w.done();
});

test('a page whose first row is gone starts at the next row it had, and the oldest page is not lost', async () => {
  const blocks = blocksOf(0, 500);
  const w = await window(blocks);
  await act(async () => w.out.now.reveal());
  const [page] = w.out.now.pages;
  const next = blocks.filter((b) => blockKey(b) !== page.key);
  await w.render({ blocks: next });
  assert.equal(w.out.now.pages.length, 1);
  assert.equal(w.out.now.pages[0].key, page.key);
  assert.equal(w.out.now.pages[0].blocks.length, page.blocks.length - 1);
  // and a page with nothing left of it is dropped
  await w.render({ blocks: next.filter((b) => !page.blocks.includes(b)) });
  assert.deepEqual(w.out.now.pages, []);
  await w.done();
});

test('while the saved rows are drawn cut to the first answer no page is mounted, and another chat starts without any', async () => {
  const blocks = blocksOf(0, 500);
  const held = await window(blocks, 'c', true, true);
  assert.equal(held.out.now.tail.length, 30, 'the newest rows the Mac will send');
  await act(async () => held.out.now.reveal());
  assert.deepEqual(held.out.now.pages, [], 'rows above would move the ones the Mac replaces');
  await held.render({ hold: false, trim: true });
  assert.deepEqual(held.out.now.pages, [], 'and none is left over from then');
  await held.done();
  const w = await window(blocks);
  await act(async () => w.out.now.reveal());
  assert.equal(w.out.now.pages.length, 1);
  await w.render({ reset: 'other' });
  assert.deepEqual(w.out.now.pages, []);
  assert.equal(w.out.now.tail.length, TAIL);
  await w.done();
});

test('a chat drawn while the Mac is away keeps the pages the reader asked for when the Mac wakes', async () => {
  const blocks = blocksOf(0, 500);
  const w = await window(blocks, 'c', true, false);
  assert.equal(w.out.now.tail.length, TAIL, 'asleep, not cut to the first answer');
  await act(async () => w.out.now.reveal());
  await w.render({ hold: false, trim: true });
  assert.equal(w.out.now.pages.length, 1, 'the pages stay under a reader reading them');
  assert.equal(w.out.now.swaps, 1);
  await w.done();
});

test('a page named by a row that was never held starts nowhere, and one named by a step starts at the run that took it in', () => {
  const blocks = [row('a'), runOf('R', 'S'), row('b')];
  const leaves = new Map([
    ['a', 0],
    ['R', 1],
    ['S', 1],
    ['b', 2],
  ]);
  assert.equal(pageAt(leaves, [], 'S'), 1);
  assert.equal(pageAt(leaves, blocks, 'unknown'), -1);
  assert.equal(pageAt(leaves, [row('x'), row('y'), row('b')], 'x'), 2, 'the next row it had that is still there');
});

test('when the computer takes the newest rows back, the rows in the pages stay in their pages: none is mounted anew in the tail', async () => {
  const blocks = blocksOf(0, 500);
  const w = await window(blocks);
  await act(async () => w.out.now.reveal());
  await act(async () => w.out.now.reveal());
  const [older, newer] = w.out.now.pages;
  // the whole tail and the last two rows of the page above it go, and a short answer follows
  const left = blocks.slice(0, 500 - TAIL - 2);
  await w.render({ blocks: [...left, row('n1')] });
  assert.equal(w.out.now.pages[0], older, 'the older page is the same object: nothing to draw');
  assert.equal(w.out.now.pages[1].key, newer.key);
  assert.deepEqual(w.out.now.pages[1].blocks.map(blockKey), newer.blocks.slice(0, -2).map(blockKey));
  assert.deepEqual(w.out.now.tail.map(blockKey), ['n1']);
  // the next rows follow in the tail, the pages are left alone
  const before = w.out.now.pages;
  await w.render({ blocks: [...left, row('n1'), row('n2'), row('n3')] });
  assert.equal(w.out.now.pages.length, 2);
  assert.ok(
    w.out.now.pages.every((page: unknown, i: number) => page === before[i]),
    'the same pages: nothing to draw',
  );
  assert.deepEqual(w.out.now.tail.map(blockKey), ['n1', 'n2', 'n3']);
  await w.done();
});

test('rows taken back before anything follows leave an empty tail, and the first row that follows starts it', async () => {
  const blocks = blocksOf(0, 500);
  const w = await window(blocks);
  await act(async () => w.out.now.reveal());
  await act(async () => w.out.now.reveal());
  const before = w.out.now.pages;
  const left = blocks.slice(0, 500 - TAIL);
  await w.render({ blocks: left });
  assert.deepEqual(w.out.now.tail, []);
  assert.equal(w.out.now.shown.length, 2 * PAGE, 'the pages fill the screen: none is added');
  assert.ok(w.out.now.pages.every((page: unknown, i: number) => page === before[i]));
  // the runway may still add a page above, and it stays with the others
  await act(async () => w.out.now.reveal());
  assert.equal(w.out.now.pages.length, 3);
  await w.render({ blocks: [...left, row('n1')] });
  assert.deepEqual(w.out.now.tail.map(blockKey), ['n1']);
  assert.deepEqual(w.out.now.pages.slice(1), before);
  await w.done();
});

test('when what is left of the mounted rows does not fill the screen, the rows above them are mounted in the same commit, as a page', async () => {
  const blocks = blocksOf(0, 500);
  const w = await window(blocks);
  assert.deepEqual(w.out.now.pages, []);
  const last = w.out.now.tail.at(-1);
  // the computer takes everything the chat showed back but its newest line
  const left = [...blocks.slice(0, 500 - TAIL), blocks[499]];
  await w.render({ blocks: left });
  assert.deepEqual(w.out.now.tail.map(blockKey), [blockKey(last)], 'the line that was there stays where it is mounted');
  assert.equal(w.out.now.pages.length, 1);
  assert.equal(w.out.now.shown.length, TAIL, 'as many as a chat opens with');
  assert.deepEqual(w.out.now.shown.map(blockKey), left.slice(-TAIL).map(blockKey));
  // it stays that page while the chat goes on
  const page = w.out.now.pages[0];
  await w.render({ blocks: [...left, row('n1')] });
  assert.equal(w.out.now.pages[0], page);
  assert.equal(w.out.now.pages.length, 1);
  await w.done();
});

test('a chat that loses a line or two, or is shorter than a screen, gets no page for it', async () => {
  const w = await window(blocksOf(0, 500));
  await w.render({ blocks: blocksOf(0, 498) });
  assert.deepEqual(w.out.now.pages, []);
  assert.equal(w.out.now.tail.length, TAIL - 2);
  await w.done();
  const short = await window(blocksOf(0, 5));
  await short.render({ blocks: blocksOf(0, 2) });
  assert.deepEqual(short.out.now.pages, []);
  assert.equal(short.out.now.tail.length, 2);
  await short.render({ blocks: [] });
  assert.deepEqual([short.out.now.pages, short.out.now.tail], [[], []]);
  await short.done();
});

test('nothing joins above a message that is pinned at the top, however little is left; it joins when the pin is over', async () => {
  const blocks = blocksOf(0, 500);
  const w = await window(blocks, 'c', false, false, false);
  const left = [...blocks.slice(0, 500 - TAIL), blocks[499]];
  await w.render({ blocks: left });
  assert.deepEqual(w.out.now.pages, []);
  assert.equal(w.out.now.shown.length, 1);
  await w.render({ blocks: left, joins: true });
  assert.equal(w.out.now.shown.length, TAIL);
  await w.done();
});

test('a chat that outgrows its tail keeps every block it showed: the message at the top of a new chat is not taken away while the reply grows', async () => {
  const w = await window(blocksOf(0, 3), 'c', false, false, false);
  for (const n of [TAIL, TAIL + 1, TAIL + 30]) {
    await w.render({ blocks: blocksOf(0, n) });
    assert.equal(w.out.now.hidden, 0, `${n} blocks`);
    assert.equal(w.out.now.tail.length, n);
  }
  // the message has the computer's own key by then: the next block it had is the first
  await w.render({ blocks: [row('its-own'), ...blocksOf(1, TAIL + 30)] });
  assert.equal(blockKey(w.out.now.tail[0]), 'k1');
  await w.done();
  // older rows that join above a short chat fill the tail, and the rest are held
  const short = await window(blocksOf(400, 3));
  await short.render({ blocks: blocksOf(0, 403) });
  assert.equal(short.out.now.tail.length, TAIL);
  assert.equal(short.out.now.hidden, 403 - TAIL);
  await short.done();
  // another chat starts from its own end
  const other = await window(blocksOf(0, 3));
  await other.render({ blocks: blocksOf(0, 500), reset: 'other' });
  assert.equal(other.out.now.tail.length, TAIL);
  await other.done();
});

test('saved rows that end in one long run of steps are that run alone, with no page above it, until the computer answers', async () => {
  const steps = Array.from({ length: 40 }, (_, i) => ({ key: `s${i}` }));
  const blocks = [...blocksOf(0, 60), { type: 'run', key: 'run:s0', steps, summary: '', running: false } as any];
  const w = await window(blocks, 'c', true, true);
  const first = w.out.now.shown;
  assert.deepEqual([w.out.now.tail.length, w.out.now.pages.length, w.out.now.ready], [1, 0, 0]);
  await w.render({ blocks: [...blocks], hold: true, trim: true });
  assert.equal(w.out.now.shown, first, 'drawn again, it is the same list');
  await act(async () => w.out.now.reveal());
  assert.deepEqual(w.out.now.pages, [], 'nothing above is mounted before the answer');
  await w.render({ hold: false, trim: true });
  assert.equal(w.out.now.pages.length, 1, 'and in the commit of the answer the screen is filled');
  await w.done();
});
