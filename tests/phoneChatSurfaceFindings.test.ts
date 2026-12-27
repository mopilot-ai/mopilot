// The surface path's JavaScript, against the code review's findings: one id for every bubble and the pin, an adapter that is the same across renders, the mode the page mirrors, older rows that wait while a send is pinned, the whole dock measured, instant jumps, and the props a mutant could drop.
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { act, createElement, createRoot } from './support/phone/component-kit';
import { fakeExpo, lastSurface, resetSeen, seen } from './support/phone/chatSurfaceFake';

mock.module(new URL('./support/phone/expo-core.ts', import.meta.url).href, { namedExports: fakeExpo() });
const marksPath = '../mobile/src/chat/chatMarks';
const scrollPath = '../mobile/src/chat/useChatScroll';
const framePath = '../mobile/src/chat/ChatFrame';
const gatePath = '../mobile/src/presentation/nativeGate';
const { createMarks, markOfSend, pinIdOf } = await import(marksPath);
const { useChatScroll } = await import(scrollPath);
const { ChatFrame, ChatList, useHolds } = await import(framePath);
const { nativeGate } = await import(gatePath);

const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
  resetSeen();
});
async function mount(node: unknown) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node as any));
  return { host, root };
}
async function screen(over: Record<string, unknown> = {}) {
  const out: { scroll: any; holds: boolean[] } = { scroll: null, holds: [] };
  const Screen = (props: Record<string, unknown>) => {
    const scroll = useChatScroll(true, 'c', '', () => undefined);
    out.scroll = scroll;
    out.holds.push(useHolds(scroll));
    return createElement(ChatFrame, {
      scroll,
      chat: 'c',
      streaming: !!props.streaming,
      ready: true,
      findOpen: false,
      top: null,
      dock: createElement('i', { 'data-docked': '' }),
      list: createElement(ChatList, { scroll }, createElement('i')),
    });
  };
  const view = await mount(createElement(Screen, over));
  return {
    ...out,
    ...view,
    out,
    render: (more: Record<string, unknown>) => act(async () => view.root.render(createElement(Screen, more) as any)),
  };
}
const say = (following: boolean, away: boolean, mode: 'following' | 'pinned' | 'free') =>
  act(async () => lastSurface().onState({ nativeEvent: { following, away, mode } }));

test("one id for a send: the computer's message id for the outbox bubble, the pending copy, the record and the pin, with or without pictures; else the send id", () => {
  assert.equal(markOfSend({ id: 's1', base: 0 }, 'n1'), 'n1');
  assert.equal(markOfSend({ id: 's1', nativeId: 'n0', base: 0 }, 'n1'), 'n1', 'the identity of the send just made wins');
  assert.equal(markOfSend({ id: 's1', nativeId: 'n0', base: 0 }, ''), 'n0');
  assert.equal(pinIdOf('s1', 'n1'), 'n1');
  const marks = createMarks();
  const send = { text: 'hello', id: 's1', base: 0, after: 'a', recordAfter: 'u0', seen: ['u0'] };
  assert.equal(marks.sent('s1', 'n1'), 'n1', 'a text-only send on a computer with identity');
  marks.update([send], [{ key: 'u0', role: 'user', text: 'earlier' }]);
  assert.equal(marks.outbox({ id: 's1', nativeId: 'n1' }), 'n1');
  assert.equal(marks.outbox({ id: 's1' }), 'n1', 'before the outbox stored the identity');
  assert.equal(marks.pending('sent:s1'), 'n1', 'the pending copy has no identity of its own, yet carries it');
  marks.update(
    [send],
    [
      { key: 'u0', role: 'user', text: 'earlier' },
      { key: 'u1', role: 'user', text: 'hello' },
    ],
  );
  assert.equal(marks.record({ key: 'u1' }, false), 'n1');
  assert.equal(marks.sent('s2'), 's2', 'no identity: the send id');
  assert.equal(marks.outbox({ id: 's3' }), 's3');
});

test("the adapter a quote jump captured is still the page's adapter after a re-render, and reaches the surface", async () => {
  const s = await screen();
  const first = s.out.scroll.scroller.current;
  await s.render({ streaming: true });
  await s.render({ streaming: false });
  assert.equal(s.out.scroll.scroller.current, first, 'one object for the life of the screen');
  await act(async () => first.scrollTo({ y: 300 }));
  assert.ok(seen.calls.includes('scrollTo 300'));
});

test('older rows wait while a send is pinned and join when the surface says the reader is free or following again', async () => {
  const s = await screen();
  assert.equal(s.out.holds.at(-1), true);
  await act(async () => s.out.scroll.pin('m'));
  assert.equal(s.out.holds.at(-1), false, 'pinned: a page joined above would push the message down');
  await say(false, false, 'pinned');
  assert.equal(s.out.holds.at(-1), false);
  await say(false, false, 'free');
  assert.equal(s.out.holds.at(-1), true);
  await act(async () => s.out.scroll.pin('n'));
  await say(true, false, 'following');
  assert.equal(s.out.holds.at(-1), true);
});

test('the whole dock is measured, so the page logic reads the window above all of it', async () => {
  const s = await screen();
  const dock = document.querySelector('[data-dock]') as HTMLElement;
  const props = (n: Element) => (n as any)[Object.keys(n).find((k) => k.startsWith('__reactProps$')) as string];
  const wrapper = [...dock.children].find((c) => props(c)?.onLayout);
  assert.ok(wrapper, "one measured view holds the dock's content");
  assert.ok(wrapper!.querySelector('[data-docked]'), 'the docked composer');
  await act(async () => props(wrapper!).onLayout({ nativeEvent: { layout: { height: 150 } } }));
  const views: number[] = [];
  const spy = mock.method(nativeGate, 'view', (_y: number, view: number) => void views.push(view));
  await act(
    async () =>
      void s.out.scroll.read({
        nativeEvent: { contentOffset: { y: 0 }, contentSize: { height: 900 }, layoutMeasurement: { height: 800 } },
      }),
  );
  spy.mock.restore();
  assert.deepEqual(views, [628]);
});

test('the list keeps its own props: dismiss on drag, taps handled, no insets of its own, anchoring only for a free reader, and the turn reaches the surface', async () => {
  const s = await screen({ streaming: true });
  assert.equal(lastSurface().streaming, true);
  const list = document.querySelector('[data-scrollview]') as any;
  assert.ok(list);
  const props = s.out.scroll.scrollProps;
  assert.equal(props.keyboardDismissMode, 'on-drag');
  assert.equal(props.keyboardShouldPersistTaps, 'handled');
  assert.equal(props.contentInsetAdjustmentBehavior, 'never');
  assert.equal(props.automaticallyAdjustContentInsets, false);
  const anchor = () => {
    const el = document.querySelector('[data-scrollview]') as any;
    return el && (el as any)[Object.keys(el).find((k) => k.startsWith('__reactProps$')) as string]?.maintainVisibleContentPosition;
  };
  assert.equal(anchor(), null, 'following: no anchoring, and said so (left out, React Native moves the rows to another parent)');
  await say(false, false, 'free');
  assert.deepEqual(anchor(), { minIndexForVisible: 1 });
});

test('the jump disc and a jump from outside tell the gate the view moved', async () => {
  const s = await screen();
  const open = mock.method(nativeGate, 'open', () => undefined);
  await act(async () => s.out.scroll.jump());
  assert.equal(open.mock.callCount(), 1);
  await act(async () => s.out.scroll.scroller.current.scrollTo({ y: 5 }));
  assert.equal(open.mock.callCount(), 2);
  open.mock.restore();
});

test('the scroll report is given to the page logic as the visible part, and the list reports the opening content size to the hold', async () => {
  const s = await screen();
  const shown = s.out.scroll.read({
    nativeEvent: { contentOffset: { y: 3 }, contentSize: { height: 900 }, layoutMeasurement: { height: 700 } },
  });
  assert.equal(shown.nativeEvent.layoutMeasurement.height, 684);
  await act(async () => s.out.scroll.props.onContentSizeChange());
  assert.equal(s.out.scroll.hold.holding(), true);
});

test('a chat that opens, in the middle or at its end, mounts its rows at once, with no scroll report and no seed', async () => {
  const s = await screen();
  assert.equal(s.out.scroll.props.onContentSizeChange(0, 5000), undefined);
  assert.ok(document.querySelector('[data-scrollview] i'), 'the rows are in the list in the first frame');
  assert.equal(nativeGate.viewport(), null, 'the gate waits for the first report or asks the window itself');
});
