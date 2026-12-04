// A chat that opens cold lands at its newest message even when rows lay out after the first scroll to the end (#6044): the offset moving up with no finger while the content grows is the layout, until the layout has been still for a moment or a finger touches the list.
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { act, createElement, createRoot } from './support/phone/component-kit';

const followPath = '../mobile/src/remote/useFollowEnd';
const holdPath = '../mobile/src/remote/useOpenHold';
const { useFollowEnd } = await import(followPath);
const { OPEN_SETTLE, OPEN_CAP, useRearmOnSwap } = await import(holdPath);

const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  (globalThis as any).__phoneScreenReader = false;
  mock.timers.reset();
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
});

async function probe() {
  mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const calls: { y?: number; end?: boolean }[] = [];
  let out: any;
  const Probe = () => {
    out = useFollowEnd('chat', '');
    out.ref.current = {
      scrollTo: (o: { y: number }) => calls.push({ y: o.y }),
      scrollToEnd: () => calls.push({ end: true }),
      getInnerViewRef: () => (globalThis as any).__phoneInner,
    };
    return null;
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(createElement(Probe)));
  return {
    calls,
    out: () => out,
    report: (y: number, content: number, view = 600) =>
      act(async () =>
        out.props.onScroll({
          nativeEvent: { contentOffset: { y }, contentSize: { height: content }, layoutMeasurement: { height: view } },
        }),
      ),
    grow: (h: number) => act(async () => out.props.onContentSizeChange(0, h)),
    drag: () => act(async () => out.props.onScrollBeginDrag()),
    down: () => act(async () => out.props.onTouchStart({ nativeEvent: { changedTouches: [{}], touches: [{}] } })),
    wait: (ms: number) => mock.timers.tick(ms),
  };
}

// the open: the first rows are drawn and the view is at their end; then the rest lay out below, and the offset is reported lower than it was
async function coldOpen(p: Awaited<ReturnType<typeof probe>>) {
  await p.grow(2000);
  await p.report(1400, 2000);
  await p.grow(2600);
  await p.report(1200, 2600);
}

test('rows laying out after the first scroll to the end move the offset up with no finger: the chat stays at the end, asks for it again, and shows no arrow', async () => {
  const p = await probe();
  await coldOpen(p);
  assert.equal(p.out().away, false, 'no arrow: the layout is not the reader leaving');
  assert.ok(p.calls.filter((c) => c.end).length >= 2, 'the end was asked for again after the late layout');
  // the layout goes on: more growth, another report short of the end
  await p.grow(3000);
  await p.report(1900, 3000);
  assert.equal(p.out().away, false);
});

test('a finger on the list ends the hold: the same move up is the reader leaving', async () => {
  const p = await probe();
  await p.grow(2000);
  await p.report(1400, 2000);
  await p.down();
  await p.grow(2600);
  await p.report(1200, 2600);
  assert.equal(p.out().away, true);
});

test('once the layout has been still for a moment a move up with no finger is a scroll by some means we do not see: it leaves the end', async () => {
  const p = await probe();
  await p.grow(2000);
  await p.report(1400, 2000);
  p.wait(OPEN_SETTLE + 1);
  await p.report(1200, 2000);
  assert.equal(p.out().away, true);
});

test('a chat whose content keeps changing is held only for OPEN_CAP from its opening', async () => {
  const p = await probe();
  await p.grow(2000);
  await p.report(1400, 2000);
  // content keeps arriving, each growth inside the settle time of the one before
  for (let h = 2100, t = 0; t <= OPEN_CAP; h += 100, t += OPEN_SETTLE - 100) {
    p.wait(OPEN_SETTLE - 100);
    await p.grow(h);
  }
  await p.report(1400, 2000 + 100 * 12);
  await p.report(1000, 2000 + 100 * 12);
  assert.equal(p.out().away, true, 'a stream is not a layout: past the cap the reader’s move counts');
});

// the device log of #6044: a 17833-point first paint shrinks to 9008 under the view, the list is put at the end (8401), and about 5 ms later the native view reports a decelerating run up with no finger and no call of ours
async function shrinkThenGlide(p: Awaited<ReturnType<typeof probe>>) {
  await p.grow(17833);
  await p.report(17225, 17833);
  await p.grow(9008);
  await p.report(8401, 9008);
  p.wait(5);
  for (const y of [5107, 3293, 2076, 1344, 888, 577, 352, 182, 50, -54, -204]) await p.report(y, 9008);
}

test('the content shrinks under the view and the native view glides up with no finger: still the opening, the end is asked for again, and the glide is not a touch', async () => {
  const p = await probe();
  await shrinkThenGlide(p);
  assert.equal(p.out().away, false, 'no arrow');
  assert.equal(p.out().hold.holding(), true, 'a move with no finger does not end the hold');
  const ends = p.calls.filter((c) => c.end).length;
  assert.ok(ends >= 11, `the end was asked for after every report short of it (${ends})`);
  // a finger on the list does end it
  await p.drag();
  assert.equal(p.out().hold.holding(), false);
});

test('once the layout has been still the same glide leaves the end', async () => {
  const p = await probe();
  await p.grow(9008);
  await p.report(8401, 9008);
  p.wait(OPEN_SETTLE + 1);
  await p.report(5107, 9008);
  assert.equal(p.out().away, true, 'once the layout is still the same move is a scroll we do not see');
});

test('a touch start ends the hold', async () => {
  const q = await probe();
  await q.grow(9008);
  assert.equal(q.out().hold.holding(), true);
  await q.down();
  assert.equal(q.out().hold.holding(), false, 'a touch start ends it');
});

// the Mac was away and answers late: its rows replace the saved ones after the opening's cap, the content shrinks under the view and the native view glides up with no finger
async function lateWake(p: Awaited<ReturnType<typeof probe>>, rearm: boolean) {
  await p.grow(17833);
  await p.report(17225, 17833);
  p.wait(8000);
  if (rearm) p.out().hold.rearm();
  await p.grow(9008);
  await p.report(8401, 9008);
  p.wait(5);
  for (const y of [5107, 3293, 2076, 1344, 888, 577]) await p.report(y, 9008);
}

test('a Mac that answers after the opening’s cap: the swap re-arms the hold, and the glide that follows the shrink leaves the view at the end', async () => {
  const p = await probe();
  await lateWake(p, true);
  assert.equal(p.out().away, false, 'no arrow');
  assert.equal(p.out().hold.holding(), true);
  assert.ok(p.calls.filter((c) => c.end).length >= 6, 'the end was asked for after every report short of it');
});

test('without the swap’s re-arm the same late answer is read as the reader leaving (what the hold alone could not cover)', async () => {
  const p = await probe();
  await lateWake(p, false);
  assert.equal(p.out().away, true);
});

test('a swap does not re-arm the hold for a reader who has touched the list', async () => {
  const p = await probe();
  await p.grow(2000);
  await p.down();
  p.out().hold.rearm();
  assert.equal(p.out().hold.holding(), false);
});

test('a screen reader scrolls with no finger: nothing is held for it', async () => {
  (globalThis as any).__phoneScreenReader = true;
  const p = await probe();
  await p.grow(2000);
  await p.report(1400, 2000);
  await p.report(300, 2000);
  assert.equal(p.out().hold.holding(), false);
  assert.equal(p.out().away, true, 'its move up leaves the end at once');
});

test('the hold is re-armed once for each swap of the Mac’s rows for the saved ones, and not before there is one', async () => {
  const hold = { rearm: mock.fn() };
  let swaps = 0;
  const Probe = () => (useRearmOnSwap(hold, swaps), null);
  const host = document.createElement('div');
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(createElement(Probe)));
  assert.equal(hold.rearm.mock.callCount(), 0);
  swaps = 1;
  await act(async () => root.render(createElement(Probe, { key: 'k' })));
  assert.equal(hold.rearm.mock.callCount(), 1);
});
