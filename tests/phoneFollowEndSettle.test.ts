// A chat that has just opened holds its end while its rows lay out (#6044), so a reader who scrolls up does so once the layout has been still: the scroll-up, jump-to-latest and follow-again journey on the chat screen, with a clock the test turns.
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { act, createElement, createRoot, flush, click } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';
import { fakeDraft } from './support/phone/drafts';

const threadPath = '../mobile/src/screens/Thread';
const { Thread } = await import(threadPath);
const g = globalThis as any;

const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  mock.timers.reset();
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
});

async function open() {
  g.__scrolledToEnd = [];
  const rig = scripted((m) =>
    m === 'chat.follow'
      ? {
          rev: 1,
          feedSeq: 0,
          session: { turn: 'idle', cards: [] },
          itemsShape: 'rows',
          items: Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `message ${i}` })),
        }
      : undefined,
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(createElement(Thread, { runtime: rig.runtime, chatId: 'c', back: () => {}, drafts: fakeDraft('') })));
  await flush();
  const list = () => document.querySelector('[scrolleventthrottle]')!;
  return {
    scrolls: () => g.__scrolledToEnd as { animated?: boolean }[],
    ev: () => g.__scrollEvents,
    // the native view reports a scroll; the same event reaches the DOM's scroll handler the screen listens to
    scroll: async (y: number, content = 2000, view = 600) => {
      const event = new Event('scroll');
      Object.assign(event, { contentOffset: { y }, contentSize: { height: content }, layoutMeasurement: { height: view } });
      await act(async () => void list().dispatchEvent(event));
    },
    latest: () => document.querySelector('button[aria-label="Jump to the latest message"]'),
  };
}
const grow = async (t: Awaited<ReturnType<typeof open>>) => act(async () => t.ev().onContentSizeChange());

test('a reader who scrolls up once the layout is still is not pulled down, and gets a control to jump to the latest', async () => {
  mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const t = await open();
  await t.scroll(1400);
  mock.timers.tick(1000);
  await t.scroll(300);
  mock.timers.reset();
  assert.ok(t.latest(), 'the jump control shows');
  await grow(t);
  await act(async () => t.ev().onLayout());
  assert.equal(t.scrolls().length, 0, 'neither growth nor a new layout moves a reader who scrolled up');
  await click('Jump to the latest message');
  assert.deepEqual(t.scrolls(), [{ animated: true }]);
  assert.equal(t.latest(), null);
  // the animation reports positions on the way down; they do not end the following
  await t.scroll(500);
  await t.scroll(900);
  assert.equal(t.latest(), null);
  await grow(t);
  assert.equal(t.scrolls().length, 2, 'following again');
});

test('the same move up while the rows are still laying out is the layout: no control, the view is not left, and the end is asked for again', async () => {
  mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const t = await open();
  // the rows lay out (the content reports its size), the view is at their end, and then the offset is reported lower with no finger
  await grow(t);
  await t.scroll(1400);
  const asked = t.scrolls().length;
  await t.scroll(300);
  assert.equal(t.latest(), null, 'no jump control: the opening is held');
  assert.ok(t.scrolls().length > asked, 'the end was asked for again');
  // a finger ends the hold: the same move is then the reader leaving
  await act(async () => t.ev().onScrollBeginDrag());
  await t.scroll(1400);
  await t.scroll(300);
  assert.ok(t.latest(), 'the jump control shows once the reader has touched the list');
});
