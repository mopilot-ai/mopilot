// A send in the recycled list lands as in the plain one: the sent message is brought under the top of the view for a short reply and a long one, the reply's end is known inside the room, and the bubbles' own layout places are read as places in the content.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, createElement, createRoot, flush } from './support/phone/component-kit';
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
  g.__flashModel = g.__scrolledTo = g.__scrolledToEnd = g.__phoneInner = undefined;
  for (const root of roots.splice(0)) await act(async () => root.unmount());
});

const ROWS = 60;
const FIRST = 24;
const ROW = 100;
const FOOT = 40;
const PAD = 16;
/** Where the sent message starts in the content: after every row that was there. */
const SENT_TOP = FIRST + ROWS * ROW;

/** A native list as far as the chat sees it: its content is the rows, the footer and the room, its offset is cut to that content, and it reports what it did. */
async function chat(rows = ROWS) {
  setRecycledList(true);
  g.__flashModel = { first: FIRST, row: ROW, extra: 0 };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  const items = Array.from({ length: rows }, (_, i) => ({ id: `r${i}`, role: i % 2 ? 'assistant' : 'user', text: `row-${i}` }));
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1 }),
    onEvent: () => () => {},
    request: async (method: string) =>
      method === 'chat.follow' ? { rev: 1, feedSeq: 0, session: { turn: 'idle', cards: [] }, itemsShape: 'rows', items } : {},
  };
  withOutbox(runtime);
  await act(async () => root.render(createElement(Thread, { runtime, chatId: 'c', back: () => {}, drafts: fakeDraft('and again') })));
  await flush();

  const list = () => flashCalls().props!;
  let view = 600;
  let offset = 0;
  let told = 0;
  const above = () => g.__flashModel.above ?? 0;
  // a chat held at the bottom pushes rows that do not fill the view down by what is left of it
  const margin = () =>
    list().maintainVisibleContentPosition.startRenderingFromBottom
      ? Math.max(0, view - FIRST - list().data.length * ROW - g.__flashModel.extra - above())
      : 0;
  const rowsEnd = () => FIRST + margin() + list().data.length * ROW + g.__flashModel.extra + above() + FOOT;
  const content = () => Math.max(Number(list().contentContainerStyle.minHeight ?? 0), rowsEnd() + PAD);
  const report = () =>
    list().onScroll({
      nativeEvent: { contentOffset: { y: offset }, contentSize: { height: content() }, layoutMeasurement: { height: view } },
    });
  const settle = async () => {
    for (let pass = 0; pass < 6; pass++) {
      await act(async () => {
        list().onCommitLayoutEffect?.();
        const height = content();
        if (height !== told) list().onContentSizeChange(0, (told = height));
        const asked = [...(g.__scrolledToEnd ?? []).map(() => height - view), ...(g.__scrolledTo ?? []).map((to: any) => to.y)];
        g.__scrolledTo = g.__scrolledToEnd = undefined;
        const next = Math.max(0, Math.min(asked.at(-1) ?? offset, height - view));
        if (next !== offset || asked.length) {
          offset = next;
          report();
        }
      });
      await flush();
    }
  };
  /** Lays out what reports its place: the footer's end marker, and the bubble of the message sent (its place in its own cell is 0). */
  const layOut = async () => {
    await act(async () => {
      for (const el of host.querySelectorAll('[data-scrollview] div') as any) {
        if (el.getAttribute('data-style')?.includes('"marginTop":-8')) el.__onLayout?.({ nativeEvent: { layout: { y: FOOT } } });
        else if (el.textContent === 'and again') el.__onLayout?.({ nativeEvent: { layout: { y: 0, height: ROW } } });
      }
    });
  };
  await act(async () => list().onLayout({ nativeEvent: { layout: { height: view } } }));
  await layOut();
  await settle();
  offset = content() - view;
  await act(async () => report());
  return {
    host,
    settle,
    layOut,
    offset: () => offset,
    /** Where the message sent really is in the content now. */
    sentTop: () => FIRST + margin() + rows * ROW + above(),
    /** Rows above the message grow (or, below zero, go away) with no layout of the message itself. */
    moveAbove: async (by: number) => {
      g.__flashModel.above = by;
      await settle();
    },
    view: () => view,
    send: async () => {
      await click('Send message');
      await flush();
      await layOut();
      await settle();
    },
    reply: async (height: number) => {
      g.__flashModel.extra = height;
      await settle();
    },
    shrink: async (height: number) => {
      // the keyboard comes up for the next message: the view gets shorter while the room is still the one made for the whole view, and the pin is over
      view = height;
      await act(async () => list().onLayout({ nativeEvent: { layout: { height } } }));
      await act(async () => g.__keyboardListeners.keyboardDidShow());
      await settle();
    },
    arrow: () => host.querySelector('[aria-label="Jump to the latest message"]') as HTMLElement | null,
  };
}

const inView = (at: { offset: () => number; view: () => number }) => SENT_TOP >= at.offset() && SENT_TOP < at.offset() + at.view();

for (const [name, height] of [
  ['a reply of one line', 20],
  ['a reply taller than the view', 2000],
] as const)
  test(`the sent message ends at the top of the view with ${name}`, async () => {
    const at = await chat();
    await at.send();
    assert.ok(inView(at), `with no reply yet: sent at ${SENT_TOP}, view from ${at.offset()}`);
    await at.reply(height);
    assert.ok(inView(at), `sent at ${SENT_TOP}, view from ${at.offset()}`);
    assert.equal(at.offset(), SENT_TOP - 8, 'it rests just under the top edge, as in the plain list');
  });

test('after a send and a shorter view, a reply below the fold shows the arrow, and the arrow goes to the reply’s end', async () => {
  const at = await chat();
  await at.send();
  await at.reply(100);
  assert.equal(at.arrow(), null, 'the reply fits');
  await at.shrink(400);
  await at.reply(400);
  const end = FIRST + (ROWS + 1) * ROW + 400 + FOOT + PAD;
  assert.ok(end - (at.offset() + at.view()) > 80, 'the reply runs past the fold');
  assert.ok(at.arrow(), 'the arrow says there is more below');
  await act(async () => at.arrow()!.click());
  await at.settle();
  assert.equal(at.offset(), end - at.view(), 'the end of the reply, not the end of what the room guessed');
});

for (const [name, by] of [
  ['a row above grows', 100],
  ['rows above go away', -424],
] as const)
  test(`a pinned message stays under the top edge when ${name}, with no layout of its own`, async () => {
    const at = await chat();
    await at.send();
    assert.equal(at.offset(), at.sentTop() - 8);
    await at.moveAbove(by);
    assert.equal(at.offset(), at.sentTop() - 8, `sent at ${at.sentTop()}, view from ${at.offset()}`);
  });

test('after a send, the list’s own scroll to the end, armed from before it, does not reach the view; before a send it does', async () => {
  const at = await chat();
  g.__scrolledToEnd = undefined;
  await act(async () => flashCalls().autoscroll());
  assert.equal(g.__scrolledToEnd?.length, 1, 'a reader at the end is carried along');
  await at.settle();
  await at.send();
  g.__scrolledToEnd = undefined;
  await act(async () => flashCalls().autoscroll());
  assert.equal(g.__scrolledToEnd, undefined);
});

test('in a short chat the sent message still ends at the top, and the list is not told to hold the bottom again after', async () => {
  const at = await chat(2);
  const position = () => flashCalls().props!.maintainVisibleContentPosition;
  assert.equal(position().startRenderingFromBottom, true);
  assert.equal(position().autoscrollToBottomThreshold, 0.1);
  await at.send();
  assert.equal(position().startRenderingFromBottom, false);
  assert.equal(position().autoscrollToBottomThreshold, undefined);
  assert.equal(at.offset(), at.sentTop() - 8, `sent at ${at.sentTop()}, view from ${at.offset()}`);
  // the arrow's jump ends the room: flipping back would make the list apply its first scroll then, to the top of the last row
  await act(async () => g.__keyboardListeners.keyboardDidShow());
  await at.reply(900);
  await act(async () => at.arrow()!.click());
  await at.settle();
  assert.equal(flashCalls().props!.contentContainerStyle.minHeight, undefined, 'the room is gone');
  assert.equal(position().autoscrollToBottomThreshold, 0.1);
  assert.equal(position().startRenderingFromBottom, false);
});
