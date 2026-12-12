// A jump (Find, a quote) in the recycled chat owns the view until it settles: one library jump at a time with the newest target winning, nothing else in the chat moving the view, one final scroll deciding where the row rests, and every way of taking the view back ending it.
import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, createElement, createRoot, flush, inputText } from './support/phone/component-kit';
import { withOutbox } from './support/phone/outbox-kit';
import { fakeDraft } from './support/phone/drafts';

// the stand-in imports react-native, which the phone test hooks resolve: it is loaded after them
const flashPath = './support/phone/flash-list';
const { flashCalls, resetFlashCalls } = await import(flashPath);
const threadPath = '../mobile/src/screens/Thread';
const flagPath = '../mobile/src/presentation/recycledList';
const { Thread } = await import(threadPath);
const { setRecycledList } = await import(flagPath);

const g = globalThis as any;
process.env.EXPO_PUBLIC_MOPILOT_FIND_IN_CHAT = '1';
const roots: any[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount());
  setRecycledList(false);
  resetFlashCalls();
  mock.timers.reset();
  g.__flashModel = g.__scrolledTo = g.__scrolledToEnd = g.__phoneInner = g.__phoneContentTop = undefined;
});

const ROWS = 60;
const FIRST = 24;
const ROW = 100;
const VIEW = 600;
const LEAD = 96;
/** The content as the native view would report it: the rows, the footer and the padding under them. */
const CONTENT = FIRST + ROWS * ROW + 200;
const END = CONTENT - VIEW;
const NUDGE = 0.5;

/** A recycled chat of 60 rows, followed at its end, with Find open. */
async function chat() {
  mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 4_000_000 });
  setRecycledList(true);
  g.__flashModel = { first: FIRST, row: ROW, extra: 0 };
  g.__phoneInner = {};
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  const items = Array.from({ length: ROWS }, (_, i) => ({ id: `r${i}`, role: i % 2 ? 'assistant' : 'user', text: `row-${i}-end` }));
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1 }),
    onEvent: () => () => {},
    request: async (method: string) =>
      method === 'chat.follow' ? { rev: 1, feedSeq: 0, session: { turn: 'idle', cards: [] }, itemsShape: 'rows', items } : {},
  };
  withOutbox(runtime);
  const draw = (chatId: string) =>
    act(async () => root.render(createElement(Thread, { runtime, chatId, back: () => {}, drafts: fakeDraft('and again') })));
  await draw('c');
  await flush();
  const list = () => flashCalls().props!;
  const report = (y: number) =>
    act(async () =>
      list().onScroll({
        nativeEvent: { contentOffset: { y }, contentSize: { height: CONTENT }, layoutMeasurement: { height: VIEW } },
      }),
    );
  await act(async () => list().onLayout({ nativeEvent: { layout: { height: VIEW } } }));
  await act(async () => list().onContentSizeChange(0, CONTENT));
  await report(END);
  // past the opening's hold
  await act(async () => mock.timers.tick(10_000));
  await click('Chat menu');
  await click('Find');
  const forget = () => void (g.__scrolledTo = g.__scrolledToEnd = undefined);
  forget();
  return {
    host,
    draw,
    report,
    forget,
    list,
    /** Where the marker before the matched row sits in the content. */
    marker: (y: number | undefined) => void (g.__phoneContentTop = y),
    find: async (term: string) => {
      await act(async () => inputText('Find in chat', term));
      await flush();
    },
    jumps: () => flashCalls().scrollToIndex.map((to: any) => to.index),
    /** The library's jump number `n` is done. */
    settle: async (n: number) => {
      await act(async () => flashCalls().jumps[n].resolve());
      await flush();
    },
    /** What the list itself asks of its scroll node during a jump. */
    libraryScrolls: (y: number) => act(async () => flashCalls().scrollView().scrollTo({ y, animated: true })),
    moved: () => [...(g.__scrolledTo ?? []).map((to: any) => to.y), ...(g.__scrolledToEnd ?? []).map(() => 'end')],
    grow: (by: number) => act(async () => list().onContentSizeChange(0, CONTENT + by)),
  };
}
type Chat = Awaited<ReturnType<typeof chat>>;

test('a reply that grows during a jump does not move the view, and neither does the list’s own scroll to the end', async () => {
  const at = await chat();
  await at.find('row-3-end');
  assert.deepEqual(at.jumps(), [3]);
  at.forget();
  await at.grow(300);
  await act(async () => at.list().onLayout({ nativeEvent: { layout: { height: VIEW - 100 } } }));
  await act(async () => flashCalls().autoscroll());
  assert.deepEqual(at.moved(), [], 'nothing but the jump moves the view');
});

test('after a jump the chat stays where it landed while a reply streams', async () => {
  const at = await chat();
  await at.find('row-3-end');
  at.marker(324);
  await at.settle(0);
  at.forget();
  await at.grow(300);
  assert.deepEqual(at.moved(), [], 'the reader left the end');
});

test('one library jump is in flight at a time and the newest target wins', async () => {
  const at = await chat();
  await at.find('row-3-end');
  await at.find('row-7-end');
  await at.find('row-9-end');
  assert.deepEqual(at.jumps(), [3], 'the others wait for the first to settle');
  at.forget();
  await at.libraryScrolls(300);
  assert.deepEqual(at.moved(), [], 'the overtaken jump’s own scroll does not reach the view');
  await at.settle(0);
  assert.deepEqual(at.jumps(), [3, 9], 'only the latest is asked for');
  await at.libraryScrolls(900);
  assert.deepEqual(at.moved(), [900], 'the newest jump scrolls');
  assert.equal(flashCalls().scrollView().getInnerViewRef(), g.__phoneInner, 'what does not move the view is the node’s own');
  at.forget();
  at.marker(924);
  await at.settle(1);
  assert.deepEqual(at.moved(), [924 - LEAD], 'and lands once');
});

test('a jump lands once, after the library is done, with the Find bar’s lead above the marker', async () => {
  const at = await chat();
  at.marker(324);
  await at.find('row-3-end');
  assert.deepEqual(flashCalls().scrollToIndex, [{ index: 3, animated: true, viewPosition: 0, viewOffset: -LEAD }]);
  assert.deepEqual(at.moved(), [], 'the Find bar does not scroll beside the list');
  await at.settle(0);
  assert.deepEqual(at.moved(), [324 - LEAD]);
});

test('a match near the end lands at the real end, so the footer and the bottom padding count', async () => {
  const at = await chat();
  await at.report(0);
  at.forget();
  await at.find(`row-${ROWS - 1}-end`);
  at.marker(CONTENT - 100);
  await at.settle(0);
  assert.deepEqual(at.moved(), [END]);
});

test('a match whose row is not mounted at landing goes by the list’s own layout', async () => {
  const at = await chat();
  await at.find('row-3-end');
  await at.settle(0);
  assert.deepEqual(at.moved(), [FIRST + 3 * ROW - LEAD], 'the marker could not be measured');
});

const takers: [string, (at: Chat) => Promise<unknown>][] = [
  ['a finger on the list', (at) => act(async () => at.list().onTouchStart({ nativeEvent: { changedTouches: [{}], touches: [{}] } }))],
  ['a drag', (at) => act(async () => at.list().onScrollBeginDrag())],
  ['the jump arrow', () => click('Jump to the latest message')],
  ['a send', () => click('Send message')],
];
for (const [name, take] of takers)
  test(`${name} drops the jump: the pending one never starts, and the one in flight no longer moves the view`, async () => {
    const at = await chat();
    await at.find('row-3-end');
    await at.find('row-7-end');
    await take(at);
    await flush();
    at.forget();
    await at.libraryScrolls(300);
    assert.deepEqual(at.moved(), []);
    at.marker(324);
    await at.settle(0);
    assert.deepEqual(at.jumps(), [3], 'the newest target was dropped');
    assert.deepEqual(at.moved(), [END - NUDGE], 'nothing lands: the view, which said nothing since, is only made to say where it is');
  });

test('a view that reported after the swallowed scroll is not touched at all', async () => {
  const at = await chat();
  await at.find('row-3-end');
  await at.find('row-7-end');
  await act(async () => at.list().onScrollBeginDrag());
  await at.libraryScrolls(300);
  await at.report(2000);
  at.forget();
  await at.settle(0);
  assert.deepEqual(at.moved(), []);
});

test('after a send during a jump the sent message is pinned as usual', async () => {
  const at = await chat();
  await at.find('row-3-end');
  await click('Send message');
  await flush();
  at.forget();
  await at.grow(700);
  assert.deepEqual(at.moved(), [CONTENT - 16], 'the pin’s own scroll runs: the jump no longer holds the view');
});

const leavers: [string, (at: Chat) => Promise<unknown>][] = [
  ['closing Find', () => click('Close find')],
  ['clearing the search', (at) => at.find('')],
  ['a term nothing matches', (at) => at.find('nowhere at all')],
];
for (const [name, leave] of leavers)
  test(`${name} drops the pending jump and nothing lands`, async () => {
    const at = await chat();
    await at.find('row-3-end');
    await at.find('row-7-end');
    await leave(at);
    await flush();
    at.forget();
    at.marker(324);
    await at.settle(0);
    assert.deepEqual(at.jumps(), [3]);
    assert.deepEqual(at.moved(), []);
  });

test('another chat drops the jump', async () => {
  const at = await chat();
  await at.find('row-3-end');
  await at.find('row-7-end');
  await at.draw('d');
  await flush();
  at.forget();
  await at.libraryScrolls(300);
  assert.deepEqual(at.moved(), []);
  at.marker(324);
  await at.settle(0);
  assert.deepEqual(at.jumps(), [3]);
  assert.deepEqual(at.moved(), [END - NUDGE], 'the same view is still there: it is made to say where it is');
});

const touch = (at: Chat) =>
  act(async () => {
    at.list().onTouchStart({ nativeEvent: { changedTouches: [{}], touches: [{}] } });
    at.list().onTouchEnd({ nativeEvent: { changedTouches: [{}], touches: [] } });
  });
const wait = (ms: number) => act(async () => mock.timers.tick(ms));

test('a touch that never becomes a drag ends the jump for good, however long the library takes', async () => {
  const at = await chat();
  await at.find('row-3-end');
  await at.find('row-7-end');
  await touch(at);
  at.forget();
  at.marker(324);
  await wait(10_000);
  await at.libraryScrolls(300);
  await act(async () => flashCalls().scrollView().scrollToEnd({ animated: true }));
  assert.deepEqual(at.moved(), []);
  assert.deepEqual(at.jumps(), [3]);
});

test('a touch after the time limit released the view: the late library jump still moves nothing', async () => {
  const at = await chat();
  await at.find('row-3-end');
  at.marker(324);
  await wait(2000);
  await at.report(324 - LEAD);
  await touch(at);
  at.forget();
  await at.libraryScrolls(300);
  await act(async () => flashCalls().scrollView().scrollToEnd({ animated: true }));
  assert.deepEqual(at.moved(), []);
  await at.settle(0);
  assert.deepEqual(at.moved(), [324 - LEAD - NUDGE], 'only the report of where the view is');
});

test('a late library jump does not override the landing the time limit made', async () => {
  const at = await chat();
  await at.find('row-3-end');
  at.marker(324);
  await wait(2000);
  at.forget();
  await at.libraryScrolls(300);
  assert.deepEqual(at.moved(), []);
});

test('at the time limit a waiting target lands by the list’s layout: no second library jump overlaps the first', async () => {
  const at = await chat();
  await at.find('row-3-end');
  await at.find('row-7-end');
  at.forget();
  await wait(2000);
  assert.deepEqual(at.jumps(), [3]);
  assert.deepEqual(at.moved(), [FIRST + 7 * ROW - LEAD]);
  at.forget();
  await at.libraryScrolls(300);
  assert.deepEqual(at.moved(), []);
});

test('a target asked for while a late library jump is still out waits for it', async () => {
  const at = await chat();
  await at.find('row-3-end');
  await wait(2000);
  await at.find('row-7-end');
  assert.deepEqual(at.jumps(), [3]);
  await at.settle(0);
  assert.deepEqual(at.jumps(), [3, 7]);
});

test('a jump the library never finishes does not hold the view for ever: it lands and the chat answers again', async () => {
  const at = await chat();
  await at.find('row-3-end');
  at.forget();
  at.marker(324);
  await act(async () => mock.timers.tick(10_000));
  assert.deepEqual(at.moved(), [324 - LEAD]);
  at.forget();
  await click('Jump to the latest message');
  assert.deepEqual(at.moved(), ['end']);
});

test('a jump the library rejects still lands and lets the view go', async () => {
  const at = await chat();
  await at.find('row-3-end');
  at.forget();
  at.marker(324);
  await act(async () => flashCalls().jumps[0].reject(new Error('no')));
  await flush();
  assert.deepEqual(at.moved(), [324 - LEAD]);
});

test('switching the recycled list off mid-jump lets the view go', async () => {
  const at = await chat();
  await at.find('row-3-end');
  await act(async () => setRecycledList(false));
  await flush();
  at.forget();
  await at.settle(0);
  assert.deepEqual(at.moved(), [], 'the old list’s jump lands nowhere');
  await act(async () => g.__scrollEvents.onContentSizeChange(0, CONTENT + 300));
  await click('Jump to the latest message');
  assert.deepEqual(at.moved(), ['end']);
});
