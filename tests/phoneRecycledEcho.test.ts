// The recycled chat's scrolling does not feed itself: the list's answer to a scroll it was asked for is not the reader letting go (#6332).
import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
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
const roots: any[] = [];
afterEach(async () => {
  setRecycledList(false);
  resetFlashCalls();
  mock.timers.reset();
  g.__scrolledToEnd = undefined;
  for (const root of roots.splice(0)) await act(async () => root.unmount());
});

async function mount() {
  setRecycledList(true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  const items = Array.from({ length: 60 }, (_, i) => ({ id: `r${i}`, role: i % 2 ? 'assistant' : 'user', text: `row-${i}` }));
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1 }),
    onEvent: () => () => {},
    request: async (method: string) =>
      method === 'chat.follow' ? { rev: 1, feedSeq: 0, session: { turn: 'idle', cards: [] }, itemsShape: 'rows', items } : {},
  };
  withOutbox(runtime);
  await act(async () => root.render(createElement(Thread, { runtime, chatId: 'c', back: () => {}, drafts: fakeDraft('') })));
  await flush();
}

const report = (y: number, content = 1000, view = 600) => ({
  nativeEvent: { contentOffset: { y }, contentSize: { height: content }, layoutMeasurement: { height: view } },
});
const list = () => flashCalls().props!;
const ends = (): number => g.__scrolledToEnd?.length ?? 0;

/** The device's answer to each scroll to the end: the place it stands (a little short, as a list still measuring its cells reports it) and a momentum end. Returns how many it answered. */
async function answer(from: number, cap = 40) {
  let answered = from;
  for (let n = 0; n < cap; n++) {
    if (ends() <= answered) return n;
    answered += 1;
    await act(async () => {
      list().onScroll(report(390));
      list().onMomentumScrollEnd({});
    });
  }
  return cap;
}

async function fling() {
  await act(async () => {
    list().onScrollBeginDrag({});
    list().onScroll(report(390));
    list().onScrollEndDrag({ nativeEvent: { velocity: { y: 2 } } });
    list().onMomentumScrollEnd({});
  });
}

test('a glide that ends a little short of the end asks for it once, and the list’s own answer does not ask again', async () => {
  await mount();
  await act(async () => {
    list().onLayout({ nativeEvent: { layout: { height: 600 } } });
    list().onContentSizeChange(0, 1000);
  });
  const before = ends();
  await fling();
  assert.equal(ends(), before + 1, 'the reader let go: the rest of the way is asked for');
  assert.equal(await answer(before), 1, 'the answer to that scroll is not the reader letting go again');
  assert.equal(ends(), before + 1);
});

test('a momentum end nobody’s finger is behind (a scroll the list or the chat made) asks for nothing', async () => {
  await mount();
  await act(async () => {
    list().onLayout({ nativeEvent: { layout: { height: 600 } } });
    list().onContentSizeChange(0, 1000);
    list().onScroll(report(390));
  });
  const before = ends();
  for (let i = 0; i < 10; i++) await act(async () => list().onMomentumScrollEnd({}));
  assert.equal(ends(), before);
});
