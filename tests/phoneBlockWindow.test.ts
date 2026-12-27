// A long chat mounts its newest blocks only (a screen and a half by estimated height); older ones the phone already holds come a page at a time as the reader scrolls up, before the computer is asked (#4986 F4b).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush, click } from './support/phone/component-kit';
import { withOutbox } from './support/phone/outbox-kit';
import { fakeDraft } from './support/phone/drafts';
import { waitFor } from './support/waitFor.ts';

const threadPath = '../mobile/src/screens/Thread';
const windowPath = '../mobile/src/remote/useBlockWindow';
const { Thread } = await import(threadPath);
const heightsPath = '../mobile/src/presentation/rowHeights';
const { blockKey, windowStart, FIRST_SCREENS, PAGE_SCREENS, FIRST_LEAST } = await import(windowPath);
const { blocksWithin } = await import(heightsPath);

// the test phone is 390 x 800 points; every row here is one short line
const lines = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    type: 'row',
    row: { key: `r${i}`, role: i % 2 === 0 ? 'user' : 'assistant', text: `row-${i}-end` },
  })) as any[];
/** How many rows a chat of `n` of them opens with, and how many one page adds. */
const FIRST = (n: number) => blocksWithin(lines(n), 800 * FIRST_SCREENS, 390, FIRST_LEAST);
const PAGE = (n: number) => blocksWithin(lines(n), 800 * PAGE_SCREENS, 390, 1);

/** `n` saved rows, each its own block: you and the reply in turn, so nothing folds into a run. */
const rowsOf = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `r${i}`, role: i % 2 === 0 ? 'user' : 'assistant', text: `row-${i}-end` }));
const shownCount = (host: HTMLElement) => (host.textContent!.match(/row-\d+-end/g) ?? []).length;

async function mount(n: number) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const reads: any[] = [];
  const listeners = new Set<(e: any) => void>();
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1 }),
    onEvent: (f: (e: any) => void) => (listeners.add(f), () => listeners.delete(f)),
    request: async (method: string, params: any) => {
      if (method === 'chat.follow')
        return { rev: 1, feedSeq: 0, session: { turn: 'idle', cards: [] }, itemsShape: 'rows', items: rowsOf(n) };
      if (method === 'chat.read') {
        reads.push(params);
        return { chatId: 'c', rows: [{ id: 'r-older', role: 'user', text: 'row-older-end' }], more: false };
      }
      return {};
    },
  };
  withOutbox(runtime);
  await act(async () => root.render(createElement(Thread, { runtime, chatId: 'c', back: () => {}, drafts: fakeDraft('') })));
  await flush();
  const open = (chatId: string) =>
    act(async () => root.render(createElement(Thread, { runtime, chatId, back: () => {}, drafts: fakeDraft('') })));
  const toTop = async () => {
    await act(async () => (globalThis as any).__scrollEvents.onScrollBeginDrag());
    const event = new Event('scroll');
    Object.assign(event, { contentOffset: { y: 0 } });
    await act(async () => void document.querySelector('[scrolleventthrottle]')!.dispatchEvent(event));
    // the finger lifts: the page of rows that waited for the reader to rest joins
    await act(async () => (globalThis as any).__scrollEvents.onScrollEndDrag({ nativeEvent: { velocity: { y: 0 } } }));
    await flush();
  };
  return {
    host,
    reads,
    emit: (e: any) => act(async () => listeners.forEach((l) => l({ kind: 'event', chatId: 'c', ...e }))),
    open,
    toTop,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test('a chat of 400 rows opens with its newest screen and a half mounted, and a short one mounts all', async () => {
  const t = await mount(400);
  assert.equal(shownCount(t.host), FIRST(400));
  assert.ok(FIRST(400) > FIRST_LEAST && FIRST(400) < 40, 'a screen and a half of one-line rows');
  assert.match(t.host.textContent!, /row-399-end/);
  assert.doesNotMatch(t.host.textContent!, /row-0-end/);
  assert.match(t.host.textContent!, /Load earlier messages/, 'the row above says there is more');
  await t.done();
  const short = await mount(10);
  assert.equal(shownCount(short.host), 10);
  assert.match(short.host.textContent!, /row-0-end/);
  await short.done();
});

test('a finger that reaches the top mounts the next page of held rows, and the computer is asked only when all are shown', async () => {
  const t = await mount(400);
  await t.toTop();
  assert.equal(shownCount(t.host), FIRST(400) + PAGE(400 - FIRST(400)));
  assert.equal(t.reads.length, 0, 'held rows first: nothing is asked of the computer');
  await waitFor(() => shownCount(t.host) >= 400, 'every held row to be mounted', { step: () => t.toTop() });
  assert.equal(shownCount(t.host), 400, 'the last page is what is left');
  assert.match(t.host.textContent!, /row-0-end/);
  assert.equal(t.reads.length, 0);
  await t.toTop();
  assert.equal(t.reads.length, 1, 'everything held is mounted: now the computer is asked for the page before');
  assert.doesNotMatch(t.host.textContent!, /row-older-end/, 'what it sends is held as data until the reader needs it');
  await t.toTop();
  assert.match(t.host.textContent!, /row-older-end/, 'and mounted when they reach the top again');
  await t.done();
});

test('the Load earlier row mounts held rows first, then asks the computer', async () => {
  const t = await mount(40);
  assert.equal(shownCount(t.host), FIRST(40));
  await click('Load earlier messages');
  assert.equal(shownCount(t.host), FIRST(40) + PAGE(40), 'one page of what is held');
  await click('Load earlier messages');
  assert.equal(shownCount(t.host), 40);
  assert.equal(t.reads.length, 0);
  await click('Load earlier messages');
  assert.equal(t.reads.length, 1);
  await t.done();
});

test('the window starts at the end, keeps its first block while the chat grows, and starts again when that block is gone', () => {
  const blocks = (n: number, from = 0) =>
    Array.from({ length: n }, (_, i) => ({ type: 'row', row: { key: `k${from + i}`, role: 'user', text: '' } })) as any[];
  const open = windowStart(blocks(300), null, 120);
  assert.equal(open.from, 300 - 120);
  assert.equal(open.anchor, blockKey(blocks(300)[300 - 120]));
  const grown = windowStart(blocks(310), open.anchor, 120);
  assert.equal(grown.from, 300 - 120, 'nothing falls off the top while the chat grows');
  assert.equal(windowStart(blocks(300, 1000), open.anchor, 120).from, 300 - 120, 'the first block is gone: from the end again');
  assert.deepEqual(windowStart(blocks(30), null, 120), { from: 0, anchor: null });
  assert.deepEqual(windowStart(blocks(30), 'gone', 120), { from: 0, anchor: null }, 'a short chat whose first block went shows all of it');
});

test('a send on its way that the computer has saved is still where the window starts, however much came with its record', () => {
  const row = (key: string, role: string, text: string, optimistic = false) =>
    ({ type: 'row', row: { key, role, text, ...(optimistic ? { optimistic } : {}) } }) as any;
  const answers = (n: number, of: string) => Array.from({ length: n }, (_, i) => row(`${of}${i}`, 'assistant', `part ${i}`));
  const [sent, record] = [row('sent:1', 'user', 'Hello there', true), row('["item","u"]', 'user', ' Hello there ')];
  const whole = windowStart([record, ...answers(40, 'a')], null, 10, [sent]);
  assert.deepEqual(whole, { from: 0, anchor: blockKey(record) }, 'the first message of a new chat stays the first');
  const twice = [row('old', 'user', 'Hello there'), ...answers(40, 'a'), record, ...answers(40, 'b')];
  assert.equal(windowStart(twice, null, 10, [sent]).from, 41, 'an older message of the same words is not it');
  const above = answers(5, 'r');
  assert.equal(windowStart([...above, record, ...answers(40, 'a')], 'sent:1', 10, [...above, sent]).from, 5, 'the tail started at it');
  assert.equal(
    windowStart([row('other', 'user', 'Bye'), ...answers(40, 'a')], null, 10, [sent]).from,
    31,
    'with no record of it: the newest',
  );
  const before = [...answers(5, 'r'), row('old', 'user', 'Hello there'), ...answers(40, 'a')];
  assert.equal(
    windowStart(before, 'sent:1', 10, [...before, sent]).from,
    36,
    'the same words said earlier are not its record, when the send is gone',
  );
});

test('another chat opens at its end again, not where the last one was scrolled to', async () => {
  const t = await mount(400);
  await t.toTop();
  assert.equal(shownCount(t.host), FIRST(400) + PAGE(400 - FIRST(400)));
  await t.open('other');
  await flush();
  assert.equal(shownCount(t.host), FIRST(400));
  await t.done();
});

test('a streamed delta while the reader is far up changes the live reply only: no row above it is mounted again or moved', async () => {
  const t = await mount(400);
  await t.toTop();
  await t.toTop();
  const rows = () =>
    [...t.host.querySelectorAll('p, span, div')].filter((n) => /^row-\d+-end$/.test(n.textContent ?? '') && n.children.length === 0);
  const before = rows();
  assert.ok(before.length > FIRST(400) + PAGE(400), 'two pages are mounted above the first rows');
  await t.emit({ ev: 'items.append', feedSeq: 1, live: true, items: [{ id: 'live', type: 'agentMessage', text: 'Hello' }] });
  await t.emit({ ev: 'items.delta', feedSeq: 2, itemId: 'live', field: 'text', text: ' there' });
  assert.match(t.host.textContent!, /Hello/, 'the live reply is there (its words are revealed at the stream pace)');
  const after = rows();
  assert.equal(after.length, before.length, 'the window did not slide: nothing fell off its top');
  assert.ok(
    before.every((node) => after.includes(node)),
    'every mounted row is the same element as before',
  );
  await t.done();
});

test('a page revealed above keeps the rows under the finger as they are and brings no entrance with it', async () => {
  const t = await mount(400);
  const last = () => [...t.host.querySelectorAll('*')].find((n) => n.children.length === 0 && n.textContent === 'row-399-end')!;
  const node = last();
  // the first page draws without its entrance (the test kit keeps the entrance a row asked for as data): the page that joins above asks for none
  const entrances = () => [...t.host.querySelectorAll('[data-entering]')].filter((n) => /row-\d+-end/.test(n.textContent!)).length;
  const before = entrances();
  await t.toTop();
  assert.equal(shownCount(t.host), FIRST(400) + PAGE(400 - FIRST(400)));
  assert.equal(last(), node, 'the row at the end is the same element: nothing below was mounted again');
  assert.ok(before > 0, 'the rows of the first page asked for their entrance');
  assert.equal(entrances(), 0, 'the page asks for no entrance, and the rows under it are held: none of them glides or fades again');
  await t.done();
});

test('your own message sent in a windowed chat is the last block mounted, in the window', async () => {
  const t = await mount(400);
  await t.emit({
    ev: 'items.append',
    feedSeq: 1,
    live: true,
    items: [{ id: 'u', type: 'userMessage', content: [{ type: 'text', text: 'sent-now' }] }],
  });
  assert.match(t.host.textContent!, /sent-now/);
  assert.equal(shownCount(t.host), FIRST(400), 'the window grew at its end and kept its start');
  await t.done();
});

test('the message that opens a chat stays the same element while the answer grows past what a chat opens with', async () => {
  const t = await mount(1);
  const mine = () => [...t.host.querySelectorAll('*')].find((n) => n.children.length === 0 && n.textContent === 'row-0-end');
  const first = mine();
  assert.ok(first);
  const answers = FIRST(400) * 2;
  for (let i = 1; i <= answers; i++)
    await t.emit({ ev: 'items.append', feedSeq: i, live: true, items: [{ id: `a${i}`, type: 'agentMessage', text: `row-${i}-end` }] });
  await waitFor(() => t.host.textContent!.includes(`row-${answers}-end`));
  assert.equal(mine(), first, 'it is not taken away under the reader');
  await t.done();
});

test('a folded run of steps is known by its own key in the list, a row by the row key, and a window can start at a run', () => {
  const row = (key: string) => ({ type: 'row', row: { key, role: 'assistant', text: key } }) as any;
  const run = { type: 'run', key: 'steps-1', steps: [], running: false } as any;
  assert.equal(blockKey(run), 'run:steps-1');
  assert.equal(blockKey(row('r1')), 'r1');
  // a window of two over [row, run, row]: it starts at the run and remembers it by that key
  assert.deepEqual(windowStart([row('a'), run, row('b')], null, 2), { from: 1, anchor: 'run:steps-1' });
  assert.deepEqual(windowStart([row('a'), run, row('b')], 'run:steps-1', 2), { from: 1, anchor: 'run:steps-1' });
});

test('steps that join the run a window starts at from above change its key, and the window still starts at that run, not at the end of the chat', () => {
  const row = (key: string) => ({ type: 'row', row: { key, role: 'assistant', text: key } }) as any;
  const run = (...keys: string[]) =>
    ({ type: 'run', key: keys[0], steps: keys.map((key) => ({ key, role: 'step', text: key })), running: false }) as any;
  const before = [row('a'), run('s2', 's3'), row('b')];
  assert.deepEqual(windowStart(before, 'run:s2', 1), { from: 1, anchor: 'run:s2' });
  // a page of older steps joined the run from above: it is known by s0 now
  const after = [row('a'), run('s0', 's1', 's2', 's3'), row('b')];
  assert.deepEqual(windowStart(after, 'run:s2', 1), { from: 1, anchor: 'run:s0' }, 'the same run, under its new key');
  assert.deepEqual(windowStart(after, 'run:s0', 1), { from: 1, anchor: 'run:s0' });
  assert.deepEqual(
    windowStart(after, 'run:gone', 1),
    { from: 2, anchor: 'b' },
    'a block that is nowhere starts the window again at the end',
  );
  assert.deepEqual(windowStart(after, 'row-gone', 1), { from: 2, anchor: 'b' }, 'a row that is nowhere too');
});

test('rows mounted above a reader wait for the finger to lift, or for the glide after it to end: nothing joins above them mid-scroll (#5686)', async () => {
  const t = await mount(400);
  const ev = () => (globalThis as any).__scrollEvents;
  const top = async () => {
    const event = new Event('scroll');
    Object.assign(event, { contentOffset: { y: 0 } });
    await act(async () => void document.querySelector('[scrolleventthrottle]')!.dispatchEvent(event));
    await flush();
  };
  await act(async () => ev().onScrollBeginDrag());
  await top();
  assert.equal(shownCount(t.host), FIRST(400), 'the finger is still down: nothing is mounted above the rows being read');
  await act(async () => ev().onScrollEndDrag({ nativeEvent: { velocity: { y: 0 } } }));
  const one = FIRST(400) + PAGE(400 - FIRST(400));
  assert.equal(shownCount(t.host), one, 'it lifted: the rows join');
  // a lift with speed: the glide has to end first
  await act(async () => ev().onScrollBeginDrag());
  await top();
  await act(async () => ev().onScrollEndDrag({ nativeEvent: { velocity: { y: 2 } } }));
  assert.equal(shownCount(t.host), one, 'still gliding');
  await act(async () => ev().onMomentumScrollEnd());
  assert.ok(shownCount(t.host) > one, 'the glide ended: the rows join');
  await t.done();
});
