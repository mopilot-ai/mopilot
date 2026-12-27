// The runway keeps several screens of rows mounted above the reader: one page at a time, once the chat has appeared and the reader rests (list-pages 3.2).
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot } from './support/phone/component-kit';
const runwayPath = '../mobile/src/remote/useRunway';
const transitionPath = '../mobile/src/transition';
const { useRunway, STEP_MS, RUNWAY_SCREENS } = await import(runwayPath);
const { enableTransitionDeferral, beginTransition, endTransition } = await import(transitionPath);

afterEach(() => enableTransitionDeferral(false));
const pause = (ms: number) => act(async () => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const event = (y: number, height = 800) => ({ nativeEvent: { contentOffset: { y }, layoutMeasurement: { height } } });

type Props = { chatId?: string; hidden?: number; allowed?: boolean };
async function mount(props: Props = {}) {
  const asked: (() => void)[] = [];
  const out: { api: any } = { api: null };
  const Probe = (p: Props) => {
    out.api = useRunway({ chatId: 'a', hidden: 10, allowed: true, ...p, grow: (done: () => void) => asked.push(done) });
    return null;
  };
  const root = createRoot(document.createElement('div'));
  const render = (p: Props) => act(async () => root.render(createElement(Probe, p)));
  await render(props);
  return { out, asked, render, done: () => act(async () => root.unmount()) };
}

test('a reader close to the top gets a page, after a step, and the next only once that page has joined', async () => {
  const t = await mount();
  await act(async () => t.out.api.onScroll(event(100)));
  assert.equal(t.asked.length, 0, 'not at once: a step first');
  await pause(STEP_MS + 60);
  assert.equal(t.asked.length, 1);
  await act(async () => t.out.api.onScroll(event(90)));
  await pause(STEP_MS + 60);
  assert.equal(t.asked.length, 1, 'the page is still waiting for the reader to rest: no second one');
  await act(async () => t.asked[0]());
  await pause(STEP_MS + 60);
  assert.equal(t.asked.length, 2, 'it joined: the view is looked at again, and is still short');
  await act(async () => t.out.api.onScroll(event(RUNWAY_SCREENS * 800)));
  await act(async () => t.asked[1]());
  await pause(STEP_MS + 60);
  assert.equal(t.asked.length, 2, 'enough screens above the reader');
  await t.done();
});

test('nothing is asked when nothing is held, when the list cannot take rows above the reader, or before the list says how big it is', async () => {
  const none = await mount({ hidden: 0 });
  await act(async () => none.out.api.onScroll(event(0)));
  await pause(STEP_MS + 60);
  assert.equal(none.asked.length, 0, 'nothing held');
  await none.done();
  const pinned = await mount({ allowed: false });
  await act(async () => pinned.out.api.onScroll(event(0)));
  await pause(STEP_MS + 60);
  assert.equal(pinned.asked.length, 0, 'a sent message is pinned');
  await pinned.render({ allowed: true });
  await pause(STEP_MS + 60);
  assert.equal(pinned.asked.length, 1, 'the pin let go: the effect looks again');
  await pinned.done();
  const blind = await mount();
  await act(async () => blind.out.api.onScroll({ nativeEvent: {} }));
  await act(async () => blind.out.api.onScroll({ nativeEvent: { contentOffset: { y: 0 }, layoutMeasurement: { height: 0 } } }));
  await pause(STEP_MS + 60);
  assert.equal(blind.asked.length, 0, 'a report without a size says nothing');
  await blind.done();
});

test('a reader who has not moved gets as many screens as one who flung: the next flings travel through them', async () => {
  const t = await mount();
  await act(async () => t.out.api.onScroll(event((RUNWAY_SCREENS - 1) * 800)));
  await pause(STEP_MS + 60);
  assert.equal(t.asked.length, 1, 'a screen short, at rest');
  await act(async () => t.asked[0]());
  await act(async () => t.out.api.onScroll(event(RUNWAY_SCREENS * 800 + 10)));
  await pause(STEP_MS + 60);
  assert.equal(t.asked.length, 1, 'enough');
  await t.done();
});

test('nothing is mounted while the screen slides in, and another chat starts the runway again', async () => {
  enableTransitionDeferral(true);
  beginTransition();
  const t = await mount();
  await act(async () => t.out.api.onScroll(event(0)));
  await pause(STEP_MS + 60);
  assert.equal(t.asked.length, 0, 'the push has not ended');
  await act(async () => endTransition());
  await pause(STEP_MS + 60);
  assert.equal(t.asked.length, 1, 'it ended: the page is asked for');
  await t.render({ chatId: 'b' });
  await act(async () => t.out.api.onScroll(event(0)));
  await pause(STEP_MS + 60);
  assert.equal(t.asked.length, 2, 'the new chat asks for its own');
  await t.done();
  await pause(STEP_MS + 60);
  assert.equal(t.asked.length, 2, 'a chat that is left asks for nothing');
});

test('a step waiting when the chat is left is cancelled', async () => {
  const t = await mount();
  await act(async () => t.out.api.onScroll(event(0)));
  await t.done();
  await pause(STEP_MS + 60);
  assert.equal(t.asked.length, 0);
});

test('a reader who moved on while the step waited is not given the page', async () => {
  const t = await mount();
  await act(async () => t.out.api.onScroll(event(0)));
  await act(async () => t.out.api.onScroll(event(RUNWAY_SCREENS * 800)));
  await pause(STEP_MS + 60);
  assert.equal(t.asked.length, 0);
  await t.done();
});
