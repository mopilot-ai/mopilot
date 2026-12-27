// The surface path's JavaScript in pieces: the marks each bubble of one send carries, the window the page logic reads, the adapter every outside jump goes through, the opening hold, the anchoring mode, and the keyboard owner's handover.
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { useState } from 'react';
import { act, createElement, createRoot } from './support/phone/component-kit';
import { fakeExpo, lastSurface, resetSeen, seen } from './support/phone/chatSurfaceFake';

mock.module(new URL('./support/phone/expo-core.ts', import.meta.url).href, { namedExports: fakeExpo() });
const marksPath = '../mobile/src/chat/chatMarks';
const scrollPath = '../mobile/src/chat/useChatScroll';
const framePath = '../mobile/src/chat/ChatFrame';
const surfacePath = '../mobile/src/chat/useSurfaceScroll';
const sightPath = '../mobile/src/chat/useFieldInSight';
const ownerPath = '../mobile/src/chat/keyboardOwner';
const switchPath = '../mobile/src/chat/scrollPath';
const gatePath = '../mobile/src/presentation/nativeGate';
const overlaysPath = '../mobile/src/components/FollowOverlays';
const { createMarks, markOfSend, pinIdOf } = await import(marksPath);
const { useChatScroll } = await import(scrollPath);
const { ChatFrame, ChatList } = await import(framePath);
const { visibleReport } = await import(surfacePath);
const { useFieldInSight } = await import(sightPath);
const { useKeyboardHandover } = await import(ownerPath);
const { setOlderChatScroll, nativeChatScroll, useOlderChatScroll } = await import(switchPath);
const { claimKeyboard, setFrontChat, useChatOwnsKeyboard, useFrontChat } = await import(ownerPath);
const { nativeGate } = await import(gatePath);

const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
  setOlderChatScroll(false);
  resetSeen();
  delete (globalThis as any).__phoneKeyboardHeight;
  delete (globalThis as any).__keyboardListeners;
});
const g = globalThis as any;

function mount(node: unknown) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  return act(async () => root.render(node as any));
}

test('the id a pin asks for is the computer message id when there is one, else the send id', () => {
  assert.equal(pinIdOf('s1'), 's1');
  assert.equal(pinIdOf('s1', 'native-1'), 'native-1');
  assert.equal(pinIdOf('s1', ''), 's1');
  assert.equal(markOfSend({ id: 's1', base: 0 }), 's1');
  assert.equal(markOfSend({ id: 's1', nativeId: 'n1', base: 0 }), 'n1');
  assert.equal(markOfSend({ base: 3 }), 'sent:3', 'a first message with no send id');
});

test('the outbox bubble, the pending copy and the record linked to the send carry one mark, and the record keeps it after the send is settled', () => {
  const marks = createMarks();
  const send = { text: 'hello', id: 's1', base: 0, after: 'a', recordAfter: 'u0', seen: ['u0'] };
  const rows = [{ key: 'u0', role: 'user', text: 'earlier' }];
  marks.sent('s1');
  marks.update([send], rows);
  assert.equal(marks.outbox({ id: 's1' }), 's1');
  assert.equal(marks.pending('sent:s1'), 's1');
  assert.equal(marks.record({ key: 'u0' }, false), undefined, 'an older record has no mark');
  const withRecord = [...rows, { key: 'u1', role: 'user', text: 'hello' }];
  marks.update([send], withRecord);
  assert.equal(marks.record({ key: 'u1' }, false), 's1', 'the record that matched the send');
  marks.update([], withRecord);
  assert.equal(marks.record({ key: 'u1' }, false), 's1', 'still, after the send is gone');
});

test('a computer message id wins on the record; with no link the last row of yours is the newest send, and only when nothing else of it is drawn', () => {
  const marks = createMarks();
  assert.equal(marks.record({ key: 'u9', clientId: 'native-9' }, false), 'native-9');
  assert.equal(marks.record({ key: 'u9' }, true), undefined, 'no send yet');
  marks.sent('s2');
  assert.equal(marks.record({ key: 'u9' }, true), 's2');
  assert.equal(marks.record({ key: 'u9' }, false), undefined, 'an outbox bubble is in sight: an older record takes nothing');
  marks.update([{ text: 'x', base: 1 }], []);
  assert.equal(marks.pending('sent:1'), 'sent:1');
  assert.equal(marks.pending('sent:other'), 'sent:other');
});

test('the page logic reads the part of the list above the dock and the gap', () => {
  const event = { nativeEvent: { contentOffset: { y: 40 }, contentSize: { height: 900 }, layoutMeasurement: { height: 800 } } };
  const shown = visibleReport(event, 100);
  assert.equal(shown.nativeEvent.layoutMeasurement.height, 684);
  assert.equal(shown.nativeEvent.contentOffset.y, 40);
  assert.equal(visibleReport(event, 5000).nativeEvent.layoutMeasurement.height, 0, 'never negative');
});

async function hook(chat = 'c', release = () => undefined, findOpen = false) {
  const out: { scroll: any } = { scroll: null };
  const Screen = () => {
    const scroll = useChatScroll(true, chat, '', release);
    out.scroll = scroll;
    return createElement(ChatFrame, {
      scroll,
      chat,
      streaming: false,
      ready: true,
      lift: 0,
      findOpen,
      top: null,
      over: null,
      floating: null,
      chip: null,
      dock: null,
      list: createElement(ChatList, { scroll }, createElement('i')),
    });
  };
  await mount(createElement(Screen));
  return out;
}

test('every jump from outside goes through the adapter, instant: it reaches the surface with a place that is never above the top, and the anchoring follows what the surface says', async () => {
  const out = await hook();
  const list = out.scroll.scroller.current;
  assert.equal(out.scroll.mvcp.get(), false, 'at the end the list does not anchor');
  await act(async () => list.scrollTo({ y: -30 }));
  assert.ok(seen.calls.includes('scrollTo 0'), seen.calls.join());
  assert.equal(out.scroll.mvcp.get(), false, 'the page guesses nothing: the surface says free');
  await act(async () => lastSurface().onState({ nativeEvent: { following: false, away: false, mode: 'free' } }));
  assert.equal(out.scroll.mvcp.get(), true, 'free: the row being read stays when rows join above');
  await act(async () => list.scrollToEnd());
  assert.ok(seen.calls.includes('toEnd'));
  assert.equal(list.getInnerViewRef(), g.__phoneInner ?? null);
});

test('the list says how it anchors in every mode, "not now" with null: left out, the touch that turns the anchoring on would press nothing', async () => {
  await hook();
  const anchor = () => {
    const el = document.querySelector('[data-scrollview]') as any;
    return el[Object.keys(el).find((k) => k.startsWith('__reactProps'))!].maintainVisibleContentPosition;
  };
  for (const [mode, how] of [
    ['following', null],
    ['pinned', null],
    ['free', { minIndexForVisible: 1 }],
    ['pinned', null],
  ] as const) {
    await act(async () => lastSurface().onState({ nativeEvent: { following: mode === 'following', away: false, mode } }));
    assert.deepEqual(anchor(), how, mode);
  }
});

const say = (following: boolean, away: boolean, mode: 'following' | 'pinned' | 'free') =>
  act(async () => lastSurface().onState({ nativeEvent: { following, away, mode } }));

test('a finger that moves the list takes it from a field that was still to be brought in sight', async () => {
  const out = await hook();
  const looks: string[] = [];
  const list = { current: { getInnerViewRef: () => (looks.push('look'), null) } };
  const Page = () => (useFieldInSight(list, 90, { current: 0 }, () => false), null);
  await mount(createElement(Page));
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const keyboard = () => act(async () => g.__keyboardListeners.keyboardWillShow({ endCoordinates: { screenY: 458 } }));
    await keyboard();
    await act(async () => mock.timers.tick(50));
    assert.deepEqual(looks.splice(0), ['look']);
    await keyboard();
    await act(async () => out.scroll.props.onScrollBeginDrag());
    await act(async () => mock.timers.tick(500));
    assert.deepEqual(looks, []);
  } finally {
    mock.timers.reset();
  }
});

test("the anchoring mode is the surface's own word: what the page asked for (pin, toEnd) stands until the next word, and every other change is told, never guessed", async () => {
  const out = await hook();
  const s = out.scroll;
  assert.equal(s.mvcp.get(), false);
  assert.equal(s.pinned.get(), false);
  await act(async () => s.pin('m1'));
  assert.deepEqual(seen.calls, ['pin m1']);
  assert.equal(s.mvcp.get(), false, 'pinned');
  assert.equal(s.pinned.get(), true);
  await say(false, false, 'pinned');
  assert.equal(s.mvcp.get(), false, 'the surface says pinned: no anchoring');
  await act(async () => s.props.onScrollBeginDrag());
  assert.equal(s.pinned.get(), true, "a drag is the surface's to tell, not a guess of the page");
  // a plain touch, a lost pin or a move by something else frees the reader with no drag: the surface says so, and the page mirrors it
  await say(false, false, 'free');
  assert.equal(s.mvcp.get(), true, 'free: rows that join above keep the place');
  assert.equal(s.pinned.get(), false);
  await act(async () => s.jump());
  assert.equal(s.mvcp.get(), false);
  assert.ok(seen.calls.includes('toEnd'));
  await say(false, true, 'free');
  assert.equal(s.mvcp.get(), true, 'a reader who left the end');
  await say(true, false, 'following');
  assert.equal(s.mvcp.get(), false);
});

test('a pin the surface dropped (its row never came) is told again as the mode it is, so a free reader keeps anchoring', async () => {
  const out = await hook();
  await say(false, false, 'free');
  await act(async () => out.scroll.pin('gone'));
  assert.equal(out.scroll.mvcp.get(), false, 'asked for, until the surface says');
  await say(false, false, 'free');
  assert.equal(out.scroll.mvcp.get(), true);
});

test('the opening is held until the first drag, a tap puts the keyboard away, and the window the gate hears is the visible one', async () => {
  const out = await hook();
  const s = out.scroll;
  await act(async () => s.props.onContentSizeChange(0, 900));
  assert.equal(s.hold.holding(), true, 'rows are still laying out');
  await act(async () => s.props.onScrollBeginDrag());
  assert.equal(s.hold.holding(), false);
  g.__keyboardDismissed = 0;
  await act(async () => s.props.onTouchEnd());
  assert.equal(g.__keyboardDismissed, 1);
  // a tap on a field among the messages has just given it the keyboard; one beside it puts the keyboard away
  const field = document.body.appendChild(document.createElement('input'));
  field.focus();
  await act(async () => s.props.onTouchEnd({ target: field }));
  assert.equal(g.__keyboardDismissed, 1, 'the field keeps it');
  await act(async () => s.props.onTouchEnd({ target: document.body }));
  assert.equal(g.__keyboardDismissed, 2);
  field.remove();
  const views: [number, number][] = [];
  const stop = mock.method(nativeGate, 'view', (y: number, view: number) => void views.push([y, view]));
  await act(
    async () =>
      void s.read({ nativeEvent: { contentOffset: { y: 10 }, contentSize: { height: 900 }, layoutMeasurement: { height: 700 } } }),
  );
  stop.mock.restore();
  assert.deepEqual(views, [[10, 684]]);
});

test('the older path hands the page logic the report as it is, and the surface path draws a list without bottom padding of its own', async () => {
  const out = await hook();
  assert.deepEqual(out.scroll.contentStyle, { paddingBottom: 0 });
  assert.equal(out.scroll.holds, true);
  assert.equal(out.scroll.endMarker, null);
  assert.equal(out.scroll.native, true);
  const old: { scroll: any } = { scroll: null };
  const Old = () => ((old.scroll = useChatScroll(false, 'c', '', () => undefined)), null);
  await mount(createElement(Old));
  const report = { nativeEvent: { contentOffset: { y: 1 } } };
  assert.equal(old.scroll.read(report), report);
  assert.equal(old.scroll.native, false);
  assert.equal(old.scroll.controller, null);
  assert.deepEqual(old.scroll.contentStyle, { paddingBottom: 16, minHeight: undefined });
});

test('the switch is read when a chat opens', () => {
  assert.equal(nativeChatScroll(), true);
  setOlderChatScroll(true);
  assert.equal(nativeChatScroll(), false);
});

test('the keyboard owner changes only while the keyboard is down', async () => {
  const out = { handed: true };
  const Probe = ({ owned }: { owned: boolean }) => ((out.handed = useKeyboardHandover(owned)), null);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const show = (owned: boolean) => act(async () => root.render(createElement(Probe, { owned }) as any));
  await show(false);
  assert.equal(out.handed, false);
  await show(true);
  assert.equal(out.handed, true, 'down: at once');
  g.__phoneKeyboardHeight = 300;
  await show(false);
  assert.equal(out.handed, true, 'up: the old owner keeps it');
  g.__phoneKeyboardHeight = 0;
  await act(async () => g.__keyboardListeners.keyboardDidHide());
  assert.equal(out.handed, false, 'handed over when the keyboard has gone');
});

test(
  'the dock lifts for any keyboard while Find is open (its field is above the surface), and for the page' + "'" + 's own field otherwise',
  async () => {
    await hook('c', () => undefined, true);
    assert.equal(document.querySelector('[data-dock]')!.getAttribute('data-dock'), 'always');
    await hook('d');
    assert.equal(document.querySelectorAll('[data-dock]')[1].getAttribute('data-dock'), 'focus');
  },
);

test('what the dock holds is measured, and the page logic hears the visible window from it', async () => {
  const out = await hook();
  const dock = document.querySelector('[data-dock] div[style], [data-dock] div') as any;
  assert.ok(dock);
  await act(async () => out.scroll.setDock(120));
  const views: number[] = [];
  const spy = mock.method(nativeGate, 'view', (_y: number, view: number) => void views.push(view));
  await act(
    async () =>
      void out.scroll.read({ nativeEvent: { contentOffset: { y: 0 }, contentSize: { height: 900 }, layoutMeasurement: { height: 800 } } }),
  );
  spy.mock.restore();
  assert.deepEqual(views, [664]);
});

const propsOf = (node: Element) => (node as any)[Object.keys(node).find((k) => k.startsWith('__reactProps$')) as string];

test('the dock tells the page its height from its own layout', async () => {
  const out = await hook();
  const views: number[] = [];
  const spy = mock.method(nativeGate, 'view', (_y: number, view: number) => void views.push(view));
  const holder = document.querySelector('[data-dock]')!.firstElementChild!;
  const layout =
    propsOf(holder)?.onLayout ?? [...document.querySelectorAll('[data-dock] *')].map((n) => propsOf(n)?.onLayout).find(Boolean);
  assert.ok(layout, 'the dock content is measured');
  await act(async () => layout({ nativeEvent: { layout: { height: 90 } } }));
  await act(
    async () =>
      void out.scroll.read({ nativeEvent: { contentOffset: { y: 0 }, contentSize: { height: 900 }, layoutMeasurement: { height: 800 } } }),
  );
  spy.mock.restore();
  assert.deepEqual(views, [688], 'and it floats 6 above the edge where no home indicator keeps it further away');
});

test('scroll ends and reports the surface does not need are left alone, and the same mode twice tells nobody', async () => {
  const out = await hook();
  const s = out.scroll;
  assert.equal(s.props.onScroll(), undefined);
  assert.equal(s.props.onScrollEndDrag(), undefined);
  assert.equal(s.props.onMomentumScrollEnd(), undefined);
  let told = 0;
  const stop = s.mvcp.subscribe(() => told++);
  await act(async () => s.jump());
  await act(async () => s.jump());
  stop();
  assert.equal(told, 0, 'already at the end: nothing changes');
  await act(async () => lastSurface().onState({ nativeEvent: { following: true, away: false, mode: 'following' } }));
  assert.equal(told, 0);
});

test('another chat starts at its end with the opening held again', async () => {
  let set: (chat: string) => void = () => undefined;
  const out: { scroll: any } = { scroll: null };
  const Screen = () => {
    const [chat, setChat] = useState('a');
    set = setChat;
    out.scroll = useChatScroll(true, chat, '', () => undefined);
    return null;
  };
  await mount(createElement(Screen));
  await act(async () => out.scroll.props.onScrollBeginDrag());
  assert.equal(out.scroll.hold.holding(), false);
  await act(async () => set('b'));
  await act(async () => out.scroll.props.onContentSizeChange(0, 500));
  assert.equal(out.scroll.hold.holding(), true, 'the new chat is laying out and the old touch no longer counts');
  assert.equal(out.scroll.mvcp.get(), false);
});

test('the dock overlays show the fade always, and the disc only for a reader who is away and a chat that has rows; a card that waits marks it', async () => {
  const { createAwayStore } = await import('../mobile/src/remote/awayStore');
  const { DockOverlays } = await import(overlaysPath);
  const store = createAwayStore('');
  const count = () => document.querySelectorAll('[role="button"], [aria-label]').length;
  await mount(createElement(DockOverlays, { away: store, ready: true, jump: () => undefined }));
  const none = count();
  await act(async () => store.setAway(true));
  const away = count();
  assert.ok(away > none, 'the disc appears');
  await act(async () => store.setWaiting('card'));
  assert.ok(count() >= away, 'the same disc, marked');
  await mount(createElement(DockOverlays, { away: store, ready: false, jump: () => undefined }));
});

test('the older path pins by the text, ignores the dock and anchors unless a pin is armed', async () => {
  const old: { scroll: any } = { scroll: null };
  const Old = () => ((old.scroll = useChatScroll(false, 'c', '', () => undefined)), null);
  await mount(createElement(Old));
  assert.equal(old.scroll.setDock(10), undefined);
  assert.equal(old.scroll.mvcp.get(), true);
  await act(async () => old.scroll.pin('id', 'text'));
  assert.equal(old.scroll.mvcp.subscribe(() => undefined)(), undefined);
});

test('a screen hears the switch once, and only when it changes', async () => {
  const seenValues: boolean[] = [];
  const Probe = () => (seenValues.push(useOlderChatScroll()), null);
  await mount(createElement(Probe));
  const renders = seenValues.length;
  await act(async () => setOlderChatScroll(false));
  assert.equal(seenValues.length, renders, 'the same value tells nobody');
  await act(async () => setOlderChatScroll(true));
  assert.equal(seenValues.at(-1), true);
});

test('two screens of one chat keep its claim until both are gone', async () => {
  const owns: boolean[] = [];
  const Probe = () => (owns.push(useChatOwnsKeyboard()), null);
  const first = claimKeyboard('k');
  const second = claimKeyboard('k');
  await mount(createElement(Probe));
  await act(async () => setFrontChat('k'));
  assert.equal(owns.at(-1), true);
  await act(async () => first());
  assert.equal(owns.at(-1), true, 'one screen is left');
  await act(async () => second());
  assert.equal(owns.at(-1), false);
  await act(async () => setFrontChat(null));
});

test('the top route of the app names the chat in front, and a page that is not a chat names none', async () => {
  const owns: boolean[] = [];
  const claim = claimKeyboard('top');
  const Probe = ({ top }: { top?: { kind: string; chatId?: string } }) => (useFrontChat(top), owns.push(useChatOwnsKeyboard()), null);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const show = (top?: { kind: string; chatId?: string }) => act(async () => root.render(createElement(Probe, { top }) as any));
  await show({ kind: 'chat', chatId: 'top' });
  assert.equal(owns.at(-1), true);
  await show({ kind: 'review' });
  assert.equal(owns.at(-1), false, 'a page over the chat gives the lift back');
  await show({ kind: 'chat' });
  assert.equal(owns.at(-1), false);
  await show(undefined);
  claim();
});
