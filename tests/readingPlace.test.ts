// "Open chats where you left off": what is kept when a chat is left, and when the view goes back to it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';
import { waitFor } from './support/waitFor.ts';

const { createElement: h, act, useLayoutEffect, useMemo } = await import('react');
const { createRoot } = await import('react-dom/client');
const { useReadingPlace, latestMessageId } = await import('../src/components/thread/view/useReadingPlace.ts');
const { useMessageJumps } = await import('../src/components/thread/view/messageJumps.ts');
const { navigationId } = await import('../src/session/threadNavigation.ts');
const { useStore } = await import('../src/store/core.ts');

let note = () => {};
const jumps: string[] = [];
const jumpTarget = { current: null as string | null };
let following = false;
let gone = false;
let scroll: HTMLElement;
let pages = 0;
let older: () => Promise<void> = async () => {};

function View(p: { threadId: string; loaded: boolean; newest?: string }) {
  const scrollRef = useMemo(() => ({ current: scroll }), []);
  note = useReadingPlace({
    ...p,
    newest: p.newest,
    scrollRef,
    following: () => following,
    jumpTarget,
    loadOlder: () => (pages++, older()),
    navigateTo: (id, _instant, down) => {
      if (gone) return;
      jumps.push(id);
      jumpTarget.current = id;
      scroll.scrollTop = down;
    },
  });
  return null;
}

const rect = (top: number) => () => ({ top }) as DOMRect;
const frame = () => act(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
const places = () => useStore.getState().readingPlaces;
const on = (reopenWhereLeft: boolean) => useStore.setState((s) => ({ prefs: { ...s.prefs, reopenWhereLeft } }));

test('the message at the top is kept when a chat is left, and gone back to when something new came', async () => {
  scroll = document.createElement('div');
  scroll.getBoundingClientRect = rect(0);
  for (const [id, bottom] of [
    ['m1', -90],
    ['m2', -40],
    ['m3', 90],
  ] as const) {
    const a = document.createElement('div');
    a.dataset.navigationId = id;
    a.getBoundingClientRect = rect(bottom);
    scroll.append(a);
  }
  on(true);
  const root = createRoot(document.createElement('div') as any);
  const show = async (threadId: string, newest: string | undefined, loaded = true) => {
    await act(() => root.render(h(View, { threadId, newest, loaded })));
    await frame();
  };
  await show('a', 'm3', false);
  note();
  await show('b', 'x', false);
  assert.deepEqual(places(), {}, 'a chat still loading keeps what it had');

  await show('a', 'm3');
  note();
  await show('b', 'x');
  assert.deepEqual(places(), { a: { message: 'm2', offset: 56, last: 'm3' } });

  await show('a', 'm3');
  assert.deepEqual(jumps, [], 'nothing new: it opens at its end');
  await show('b', 'x');
  assert.deepEqual(places(), {}, 'left at its end');

  useStore.setState({ readingPlaces: { a: { message: 'm2', offset: 56, last: 'm3' } } });
  await show('a', 'm4');
  assert.deepEqual(jumps, ['m2']);
  assert.equal(scroll.scrollTop, 56, 'down the message to where the top was');
  await show('b', 'x');
  assert.deepEqual(places(), { a: { message: 'm2', offset: 56, last: 'm4' } }, 'not scrolled since: the same place');

  jumpTarget.current = 'searched';
  await show('a', 'm5');
  assert.deepEqual(jumps, ['m2'], 'a jump asked for is left alone');
  jumpTarget.current = null;
  await show('b', 'x');

  useStore.setState({ readingPlaces: { a: { message: 'm2', offset: 56, last: 'm3' } } });
  gone = true;
  await show('a', 'm5');
  await show('b', 'x');
  assert.deepEqual(places(), {}, 'a message that is gone is forgotten');
  gone = false;

  await show('a', 'm5');
  following = true;
  note();
  window.dispatchEvent(new window.Event('pagehide'));
  assert.deepEqual(places(), {});
  following = false;

  on(false);
  useStore.setState({ readingPlaces: { a: { message: 'm2', offset: 56, last: 'm3' } } });
  await show('b', 'x');
  await show('a', 'm5');
  assert.deepEqual(jumps, ['m2'], 'off');
  let looked = 0;
  const parts = [scroll, ...scroll.children] as HTMLElement[];
  const measures = parts.map((el) => el.getBoundingClientRect);
  const finds = scroll.querySelectorAll;
  parts.forEach((el, i) => (el.getBoundingClientRect = () => (looked++, measures[i].call(el))));
  scroll.querySelectorAll = ((s: string) => (looked++, finds.call(scroll, s))) as typeof finds;
  note();
  assert.equal(looked, 0, 'a scroll with the setting off reads no message place');
  parts.forEach((el, i) => (el.getBoundingClientRect = measures[i]));
  scroll.querySelectorAll = finds;
  await show('b', 'x');
  assert.deepEqual(places(), {});

  on(true);
  await show('c', 'm9');
  for (const a of scroll.children) (a as HTMLElement).getBoundingClientRect = rect(100);
  note();
  await show('b', 'x');
  assert.deepEqual(places().c, { message: 'm1', offset: 0, last: 'm9' });
  useStore.setState({ readingPlaces: {} });
  await show('c', undefined);
  note();
  scroll.replaceChildren();
  note();
  await act(() => root.unmount());
  assert.deepEqual(places(), {});
});

test('the latest message is a reply or yours, never a step', () => {
  const items = [
    { id: 'u', type: 'userMessage' },
    { id: 'a', type: 'agentMessage' },
    { id: 'c', type: 'commandExecution' },
  ];
  assert.equal(latestMessageId([{ items }]), 'a');
  assert.equal(latestMessageId([{ items: items.slice(0, 1) }]), 'u');
  assert.equal(latestMessageId([]), undefined);
});

test('a kept place older than the loaded page is paged back to, and kept when the visit ends first', async () => {
  scroll = document.createElement('div');
  scroll.getBoundingClientRect = rect(0);
  on(true);
  jumpTarget.current = null;
  jumps.length = 0;
  const kept = { a: { message: 'm1', offset: 4, last: 'm3' } };
  const cursor = (olderCursor: string | null) => useStore.setState({ runtime: { a: { olderCursor } } } as never);
  const reset = (c: string | null = '3') => {
    useStore.setState({ readingPlaces: structuredClone(kept) });
    cursor(c);
    gone = true;
    pages = 0;
    jumpTarget.current = null;
  };
  const root = createRoot(document.createElement('div') as any);
  const show = async (threadId: string, newest = 'm9') => {
    await act(() => root.render(h(View, { threadId, newest, loaded: true })));
    await frame();
    await frame();
  };

  // two pages back the message is there
  older = async () => {
    cursor(String(3 - pages));
    if (pages === 2) gone = false;
  };
  reset();
  await show('a');
  assert.equal(pages, 2);
  assert.deepEqual(jumps, ['m1']);
  await show('b');
  assert.deepEqual(places().a, { message: 'm1', offset: 4, last: 'm9' });

  // the history runs out: it is gone
  older = async () => cursor(null);
  reset();
  await show('a');
  await show('b');
  assert.deepEqual(places(), {});

  // a chat with endless pages gives up
  older = async () => cursor(`p${pages}`);
  reset();
  await show('a');
  await act(async () => void (await waitFor(() => pages === 50, 'the last page asked for')));
  await frame();
  assert.equal(pages, 50);
  await show('b');
  assert.deepEqual(places(), {});

  // a page that does not come keeps the place
  older = async () => {};
  reset();
  await show('a');
  assert.equal(pages, 1);
  await show('b');
  assert.deepEqual(places(), kept);

  // left while a page is still coming
  let arrive = () => {};
  older = () => new Promise<void>((done) => (arrive = done));
  reset();
  await show('a');
  await show('b');
  await act(async () => arrive());
  await frame();
  assert.deepEqual(places(), kept);
  assert.equal(pages, 1);

  // the reader takes the view over: where they are is what is noted
  reset();
  await show('a');
  scroll.dispatchEvent(new window.Event('wheel') as any);
  scroll.dispatchEvent(new window.Event('keydown') as any);
  await act(async () => arrive());
  await frame();
  assert.equal(pages, 1);
  await show('b');
  assert.deepEqual(places(), {});

  // a jump asked for, or something sent, while a page was coming
  for (const meanwhile of [async () => void (jumpTarget.current = 'searched'), () => show('a', 'm10')]) {
    reset();
    await show('a');
    await meanwhile();
    await frame();
    cursor('2');
    await act(async () => arrive());
    await frame();
    assert.equal(pages, 1);
    jumpTarget.current = null;
    await show('b');
    assert.deepEqual(places(), {});
  }
  gone = false;
  await act(() => root.unmount());
});

test('the exact spot is reached in a turn that is drawn only after the next frame', async (t) => {
  scroll = document.createElement('div');
  scroll.getBoundingClientRect = rect(0);
  Object.defineProperties(scroll, { scrollHeight: { value: 2000 }, clientHeight: { value: 300 } });
  const turns = [{ id: 't1', items: [{ id: 'u1', type: 'userMessage', content: [{ type: 'text', text: 'Hi' }] }] }] as any;
  const id = navigationId('t1', 'u1', 0);
  const message = document.createElement('div');
  message.dataset.navigationId = id;
  message.getBoundingClientRect = () => rect(400 - scroll.scrollTop)();
  let jumpAgain = (_id: string) => {};
  /** A view with its real jumps: a turn far from the screen is a placeholder until a jump pins it. */
  function Chat() {
    const scrollRef = useMemo(() => ({ current: scroll }), []);
    const { target, turn, navigateTo, again } = useMessageJumps({ scrollRef, turns, follow: () => {}, onJump: () => {} });
    jumpAgain = again;
    useLayoutEffect(() => void (turn === 't1' && scroll.append(message)), [turn]);
    const place = { threadId: 'a', loaded: true, newest: 'm9', scrollRef, following: () => false, loadOlder: async () => {} };
    useReadingPlace({ ...place, jumpTarget: target, navigateTo });
    return null;
  }
  on(true);
  useStore.setState({ readingPlaces: { a: { message: id, offset: 117, last: 'm3' } } });
  const frames: FrameRequestCallback[] = [];
  t.mock.method(globalThis, 'requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
  const nextFrame = () => frames.splice(0).forEach((run) => run(0));
  const root = createRoot(document.createElement('div') as any);
  await act(() => root.render(h(Chat)));
  // React draws when `act` ends, so the next frame comes first, as it does while the machine is busy
  await act(() => {
    nextFrame();
    nextFrame();
  });
  assert.equal(message.parentElement, scroll);
  assert.equal(scroll.scrollTop, 400 - 16 + 117);
  // an older page goes in above it: the same spot, not the message's start
  message.getBoundingClientRect = () => rect(1300 - scroll.scrollTop)();
  jumpAgain(id);
  assert.equal(scroll.scrollTop, 1300 - 16 + 117);
  await act(() => root.unmount());
});
