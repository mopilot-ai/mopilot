// Rows the phone holds but has not mounted come back a page at a time as the reader scrolls up, as often as the screen can draw them: they cost no request, so they neither use up the chain of unasked pages nor end the gesture (#5379).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { withOutbox } from './support/phone/outbox-kit';
import { fakeDraft } from './support/phone/drafts';

const threadPath = '../mobile/src/screens/Thread';
const earlierPath = '../mobile/src/remote/useEarlier';
const windowPath = '../mobile/src/remote/useBlockWindow';
const { Thread } = await import(threadPath);
const { SETTLE_MS } = await import(earlierPath);
const { FIRST_SCREENS, PAGE_SCREENS, FIRST_LEAST } = await import(windowPath);
const heightsPath = '../mobile/src/presentation/rowHeights';
const { blocksWithin } = await import(heightsPath);

// the test phone is 390 x 800 points and every row is one short line: the rows a chat opens with, and the rows one page adds
const lines = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    type: 'row',
    row: { key: `r${i}`, role: i % 2 === 0 ? 'user' : 'assistant', text: `row-${i}-end` },
  })) as any[];
const FIRST = blocksWithin(lines(1000), 800 * FIRST_SCREENS, 390, FIRST_LEAST);
const PAGE = blocksWithin(lines(1000), 800 * PAGE_SCREENS, 390, 1);
const after = (pages: number, total = 1000) => Math.min(total, FIRST + pages * PAGE);

const rowsOf = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `r${i}`, role: i % 2 === 0 ? 'user' : 'assistant', text: `row-${i}-end` }));
const shownCount = (host: HTMLElement) => (host.textContent!.match(/row-\d+-end/g) ?? []).length;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function mount(n: number) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1 }),
    onEvent: () => () => {},
    request: async (method: string) => {
      if (method === 'chat.follow')
        return { rev: 1, feedSeq: 0, session: { turn: 'idle', cards: [] }, itemsShape: 'rows', items: rowsOf(n) };
      if (method === 'chat.read') return { chatId: 'c', rows: [], more: false };
      return {};
    },
  };
  withOutbox(runtime);
  await act(async () => root.render(createElement(Thread, { runtime, chatId: 'c', back: () => {}, drafts: fakeDraft('') })));
  await flush();
  // `view`: the height the list says it has. It is a low one, so that the reader is further from the top than the runway reaches and only the scroll itself asks for held rows
  const scroll = async (y: number, view = 100) => {
    const event = new Event('scroll');
    Object.assign(event, { contentOffset: { y }, layoutMeasurement: { height: view } });
    await act(async () => void document.querySelector('[scrolleventthrottle]')!.dispatchEvent(event));
    await flush();
    return shownCount(host);
  };
  return {
    host,
    scroll,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test('held rows keep coming past four pages in one gesture, one page each time the screen has drawn the last', async () => {
  const t = await mount(1000);
  assert.equal(shownCount(t.host), FIRST);
  const seen: number[] = [];
  for (let i = 0; i < 8; i++) {
    seen.push(await t.scroll(1200));
    await pause(SETTLE_MS + 30);
  }
  assert.deepEqual(
    seen,
    [1, 2, 3, 4, 5, 6, 7, 8].map((k) => after(k)),
    'no ceiling at four pages: it goes on a page at a time',
  );
  await t.done();
});

/** A clock that moves only when the test says, so that "before the screen drew it" and "after" do not depend on how fast a runner is. */
function frozenClock() {
  const real = Date.now;
  let at = 1_700_000_000_000;
  Date.now = () => at;
  return { advance: (ms: number) => void (at += ms), restore: () => void (Date.now = real) };
}

test('scroll events that arrive before the screen drew a reveal ask for no second page', async () => {
  const clock = frozenClock();
  try {
    const t = await mount(1000);
    const burst = [await t.scroll(1200), await t.scroll(1100), await t.scroll(1000), await t.scroll(900)];
    assert.deepEqual(burst, [after(1), after(1), after(1), after(1)]);
    await t.done();
  } finally {
    clock.restore();
  }
});

test('rows revealed above a reader wait for the finger to lift, and a finger that reaches the top mounts one page, once, when it lifts', async () => {
  const clock = frozenClock();
  try {
    const t = await mount(1000);
    const events = () => (globalThis as any).__scrollEvents;
    const lift = () => act(async () => events().onScrollEndDrag({ nativeEvent: { velocity: { y: 0 } } }));
    await act(async () => events().onScrollBeginDrag());
    assert.equal(await t.scroll(1200), FIRST, 'the finger is down: nothing is mounted above the rows being read');
    await lift();
    assert.equal(shownCount(t.host), after(1), 'it lifted: the page joins');
    clock.advance(SETTLE_MS + 30);
    await act(async () => events().onScrollBeginDrag());
    assert.equal(await t.scroll(0, 0), after(1), 'at the top, still down: it waits');
    assert.equal(await t.scroll(0, 0), after(1), 'and one ask at the top, however many scrolls');
    await lift();
    assert.equal(shownCount(t.host), after(2), 'lifted: one page, once');
    await t.done();
  } finally {
    clock.restore();
  }
});
