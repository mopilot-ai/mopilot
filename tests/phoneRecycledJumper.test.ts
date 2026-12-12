// The jump owner's own rules, with a list a test drives by hand: overlap, every way a jump ends, a library or a measurement that never answers, and the follow hook's side of the loan (the view held, taken back, landed inside the content).
import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';

const jumpPath = '../mobile/src/components/recycledJump';
const holdPath = '../mobile/src/remote/useViewHold';
const { createJumper, useRecycledJump, JUMP_LIMIT, STRAY_LIMIT } = await import(jumpPath);
const transcriptPath = '../mobile/src/components/RecycledTranscript';
const flashPath = './support/phone/flash-list';
const { flashCalls, resetFlashCalls } = await import(flashPath);
const { useViewHold } = await import(holdPath);

const roots: any[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount());
  mock.timers.reset();
  resetFlashCalls();
  const g = globalThis as any;
  g.__phoneContentTop = g.__flashModel = g.__scrolledTo = g.__scrolledToEnd = undefined;
});

const target = (key: string, kind: 'find' | 'quote' = 'find') => ({ kind, key, lead: 10, animated: true });

/** A list of the rows named by `keys`, whose jumps and measurements a test answers. */
function rig(keys = ['a', 'b', 'c']) {
  mock.timers.enable({ apis: ['setTimeout'] });
  const log: unknown[] = [];
  const jumps: (() => void)[] = [];
  const places: ((y: number | null) => void)[] = [];
  let taken = () => {};
  const jumper = createJumper(() => ({
    index: (t: { key: string }) => keys.indexOf(t.key),
    length: () => keys.length,
    scroll: (index: number) => (log.push(['scroll', index]), new Promise<void>((resolve) => jumps.push(resolve))),
    place: (_t: unknown, _index: number, done: (y: number | null) => void) => void places.push(done),
    holdView: (told: () => void) => {
      taken = told;
      log.push('held');
      return { land: (y: number) => log.push(['land', y]), release: () => log.push('released') };
    },
    resync: () => log.push('resync'),
  }));
  return {
    jumper,
    keys,
    log,
    places,
    taken: () => taken(),
    settle: async (n: number) => {
      jumps[n]();
      await flush();
    },
  };
}

test('the view is held once however many targets follow, and given back by the one landing', async () => {
  const at = rig();
  at.jumper.go(target('a'));
  at.jumper.go(target('b'));
  await at.settle(0);
  await at.settle(1);
  at.places[0](40);
  assert.deepEqual(at.log, ['held', ['scroll', 0], ['scroll', 1], ['land', 40]]);
  assert.equal(at.jumper.holding(), false);
});

test('a newer target during the landing starts at once and the older landing is forgotten', async () => {
  const at = rig();
  at.jumper.go(target('a'));
  await at.settle(0);
  at.jumper.go(target('b'));
  at.places[0](40);
  assert.deepEqual(at.log, ['held', ['scroll', 0], ['scroll', 1]]);
});

test('a target the list does not hold is refused, and an older jump then does not land', async () => {
  const at = rig();
  assert.equal(at.jumper.go(target('gone')), false);
  assert.deepEqual(at.log, [], 'nothing was held for it');
  at.jumper.go(target('a'));
  assert.equal(at.jumper.go(target('gone')), false);
  assert.equal(at.jumper.swallow(), true, 'the older one no longer moves the view');
  await at.settle(0);
  assert.deepEqual(at.log, ['held', ['scroll', 0], 'resync', 'released']);
});

test('a target that is gone when its turn comes ends the jump', async () => {
  const at = rig();
  at.jumper.go(target('a'));
  at.jumper.go(target('b'));
  at.keys.splice(1, 1);
  await at.settle(0);
  assert.deepEqual(at.log, ['held', ['scroll', 0], 'released']);
});

test('a swallowed scroll with no jump to follow it makes the view report, also when the pending target is gone', async () => {
  const at = rig();
  at.jumper.go(target('a'));
  at.jumper.go(target('b'));
  at.jumper.swallow();
  at.keys.splice(1, 1);
  await at.settle(0);
  assert.deepEqual(at.log, ['held', ['scroll', 0], 'resync', 'released']);
});

test('a target that is gone when the library is done does not land', async () => {
  const at = rig();
  at.jumper.go(target('a'));
  at.keys.splice(0, 1);
  await at.settle(0);
  assert.equal(at.places.length, 0);
  assert.deepEqual(at.log, ['held', ['scroll', 0], 'released']);
});

test('a place that cannot be told releases the view where it is', async () => {
  const at = rig();
  at.jumper.go(target('a'));
  await at.settle(0);
  at.places[0](null);
  assert.deepEqual(at.log, ['held', ['scroll', 0], 'released']);
});

test('a measurement that never answers lets the view go, and a late answer lands nowhere', async () => {
  const at = rig();
  at.jumper.go(target('a'));
  await at.settle(0);
  mock.timers.tick(JUMP_LIMIT);
  at.places[0](40);
  assert.deepEqual(at.log, ['held', ['scroll', 0], 'released']);
});

test('a library that resolves after the time limit changes nothing', async () => {
  const at = rig();
  at.jumper.go(target('a'));
  mock.timers.tick(JUMP_LIMIT);
  at.places[0](40);
  await at.settle(0);
  assert.equal(at.places.length, 1);
  assert.deepEqual(at.log, ['held', ['scroll', 0], ['land', 40]]);
});

test('a target asked for while a late jump’s landing is being measured gets its own limit, and lands by it', async () => {
  const at = rig();
  at.jumper.go(target('a'));
  mock.timers.tick(JUMP_LIMIT);
  mock.timers.tick(10);
  at.jumper.go(target('b'));
  mock.timers.tick(JUMP_LIMIT - 10);
  assert.equal(at.places.length, 1, 'the older landing’s limit does not count for the newer target');
  mock.timers.tick(10);
  at.places[1](70);
  assert.deepEqual(at.log, ['held', ['scroll', 0], ['land', 70]]);
});

test('a disposed jumper forgets the wait for the library’s own scroll to the end', async () => {
  const at = rig();
  at.jumper.go(target('c'));
  at.keys.splice(0, 1);
  await at.settle(0);
  at.jumper.dispose();
  mock.timers.tick(STRAY_LIMIT);
  assert.deepEqual(at.log, ['held', ['scroll', 2], 'released']);
});

test('after the library’s own scroll to the end has had its time, the next target gets its jump', async () => {
  const at = rig();
  at.jumper.go(target('c'));
  at.keys.splice(0, 1);
  await at.settle(0);
  at.jumper.go(target('b'));
  assert.equal(at.jumper.swallow(), true);
  mock.timers.tick(STRAY_LIMIT);
  assert.deepEqual(at.log, ['held', ['scroll', 2], ['scroll', 0]]);
  assert.equal(at.jumper.swallow(), false);
});

test('Find closed while the library is still out: the limit gives the view back and the late jump moves nothing', async () => {
  const at = rig();
  at.jumper.go(target('a'));
  at.jumper.drop('find');
  mock.timers.tick(JUMP_LIMIT);
  assert.deepEqual(at.log, ['held', ['scroll', 0], 'released']);
  assert.equal(at.jumper.swallow(), true);
  assert.equal(at.places.length, 0);
});

test('the view taken back during the landing cancels it, without releasing what is not held any more', async () => {
  const at = rig();
  at.jumper.go(target('a'));
  await at.settle(0);
  at.taken();
  at.places[0](40);
  assert.deepEqual(at.log, ['held', ['scroll', 0]]);
});

test('Find dropping its jump leaves a quote’s jump alone, and drops its own during the landing', async () => {
  const at = rig();
  at.jumper.drop('find');
  at.jumper.go(target('a', 'quote'));
  at.jumper.drop('find');
  await at.settle(0);
  at.places[0](40);
  assert.deepEqual(at.log, ['held', ['scroll', 0], ['land', 40]]);
  at.log.length = 0;
  at.jumper.go(target('b'));
  await at.settle(1);
  at.jumper.drop('find');
  at.places[1](40);
  assert.deepEqual(at.log, ['held', ['scroll', 1], 'released']);
});

test('only a scroll of a jump that lost the view is swallowed', async () => {
  const at = rig();
  assert.equal(at.jumper.swallow(), false, 'no jump');
  at.jumper.reported();
  at.jumper.go(target('a'));
  assert.equal(at.jumper.swallow(), false, 'the current jump');
  at.jumper.drop('find');
  assert.equal(at.jumper.swallow(), false, 'Find closing does not strand the list mid-jump');
  at.taken();
  assert.equal(at.jumper.swallow(), true);
  at.jumper.reported();
  await at.settle(0);
  assert.equal(at.jumper.swallow(), false);
  assert.deepEqual(at.log, ['held', ['scroll', 0]], 'the view reported, so it is not nudged');
});

test('leaving releases the view and swallows what is left; disposing forgets the pending jump', async () => {
  const at = rig();
  at.jumper.go(target('a'));
  at.jumper.leave();
  assert.deepEqual(at.log, ['held', ['scroll', 0], 'released']);
  assert.equal(at.jumper.swallow(), true);
  at.jumper.go(target('b'));
  at.jumper.dispose();
  await at.settle(0);
  mock.timers.tick(JUMP_LIMIT);
  assert.deepEqual(at.log, ['held', ['scroll', 0], 'released', 'held', 'released']);
});

/** The hook over a list a test describes. */
async function hooked(o: { marker?: boolean; inner?: unknown; list?: object | null; layout?: number | null; scroller?: boolean }) {
  mock.timers.enable({ apis: ['setTimeout'] });
  const log: unknown[] = [];
  const asked: object[] = [];
  const jumps: (() => void)[] = [];
  const marker = {
    measureLayout: (_to: unknown, done: (x: number, y: number) => void, failed: () => void) => {
      const top = (globalThis as any).__phoneContentTop;
      if (top === undefined) failed();
      else done(0, top);
    },
  };
  const node = { getInnerViewRef: () => ('inner' in o ? o.inner : {}), scrollTo: (to: { y: number }) => log.push(['scrollTo', to.y]) };
  const list = {
    scrollToIndex: (to: object) => (asked.push(to), new Promise<void>((resolve) => jumps.push(resolve))),
  };
  let api: any;
  const options = {
    list: { current: 'list' in o ? o.list : list },
    blocks: [{ type: 'row', row: { key: 'a', role: 'user', text: 't' } }],
    found: { key: 'a', marker: { current: o.marker === false ? null : marker } },
    scroller: { current: o.scroller === false ? null : node },
    startOf: () => (o.layout === undefined ? 100 : o.layout),
    holdView: () => ({ land: (y: number) => log.push(['land', y]), release: () => log.push('released') }),
  };
  function Probe({ identity }: { identity: string }) {
    api = useRecycledJump({ ...options, identity });
    return null;
  }
  const host = document.createElement('div');
  const root = createRoot(host);
  roots.push(root);
  const draw = (identity: string) => act(async () => root.render(createElement(Probe, { identity })));
  await draw('one');
  return {
    log,
    asked,
    draw,
    api: () => api,
    settle: async (n = 0) => {
      await act(async () => jumps[n]());
      await flush();
    },
  };
}

test('a quote is placed at its lead by the list’s layout, never by Find’s marker', async () => {
  const at = await hooked({});
  (globalThis as any).__phoneContentTop = 500;
  at.api().jumper.go(target('a', 'quote'));
  assert.deepEqual(at.asked, [{ index: 0, animated: true, viewPosition: 0, viewOffset: -10 }]);
  await at.settle();
  assert.deepEqual(at.log, [['land', 90]]);
});

for (const [name, o] of [
  ['no marker is mounted', { marker: false }],
  ['the content cannot be asked', { inner: null }],
  ['the follow hook has no node', { scroller: false }],
  ['the marker cannot be measured', {}],
] as const)
  test(`a match is placed by the list’s layout when ${name}`, async () => {
    const at = await hooked(o);
    at.api().jumper.go(target('a'));
    await at.settle();
    assert.deepEqual(at.log, [['land', 90]]);
  });

test('a row the list has no layout for is not landed on', async () => {
  const at = await hooked({ marker: false, layout: null });
  at.api().jumper.go(target('a'));
  await at.settle();
  assert.deepEqual(at.log, ['released']);
});

test('a list that is gone fails the jump without throwing, and the view is not left held', async () => {
  const at = await hooked({ list: null, layout: null, marker: false });
  at.api().jumper.go(target('a'));
  await flush();
  assert.deepEqual(at.log, ['released']);
});

test('the nudge after a swallowed scroll keeps inside the content, and is not made with no report to go by', async () => {
  for (const [reported, expected] of [
    [0, [['scrollTo', 0.5]]],
    [200, [['scrollTo', 199.5]]],
    [undefined, []],
  ] as const) {
    const at = await hooked({});
    const { jumper, heard } = at.api();
    heard(reported === undefined ? {} : { nativeEvent: { contentOffset: { y: reported } } });
    jumper.go(target('a'));
    jumper.go(target('gone'));
    jumper.swallow();
    await at.settle();
    assert.deepEqual(at.log, [...expected, 'released']);
    mock.timers.reset();
  }
});

test('another owner leaves the jump behind, and the same view still says where it is after the scroll that is not passed on', async () => {
  const at = await hooked({});
  at.api().heard({ nativeEvent: { contentOffset: { y: 200 } } });
  at.api().jumper.go(target('a'));
  await at.draw('two');
  assert.deepEqual(at.log, ['released']);
  assert.equal(at.api().jumper.swallow(), true);
  await at.settle();
  assert.deepEqual(at.log, ['released', ['scrollTo', 199.5]], 'nothing lands');
});

/** The recycled list itself, over rows a test can take away. */
async function listed() {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { RecycledTranscript } = await import(transcriptPath);
  const handle = { current: null as any };
  const landed: number[] = [];
  let taken = () => {};
  const row = (key: string) => ({ type: 'row', row: { key, role: 'user', text: key } });
  const root = createRoot(document.createElement('div'));
  roots.push(root);
  const holdView = (told: () => void) => ((taken = told), { land: (y: number) => landed.push(y), release: () => {} });
  const draw = (keys: string[]) =>
    act(async () =>
      root.render(
        createElement(RecycledTranscript, {
          blocks: keys.map(row),
          streamingKey: null,
          request: async () => ({}),
          chatId: 'c',
          scroller: { current: null },
          imageOwner: 'c',
          header: null,
          footer: null,
          scrollProps: {},
          contentStyle: {},
          inset: 0,
          pinned: false,
          following: () => false,
          handle,
          holdView,
        }),
      ),
    );
  (globalThis as any).__flashModel = { first: 0, row: 100, extra: 0 };
  await draw(['a', 'b', 'c', 'd', 'e']);
  return {
    handle,
    landed,
    draw,
    taken: () => taken(),
    moved: () => {
      const g = globalThis as any;
      return [...(g.__scrolledTo ?? []).map((to: any) => to.y), ...(g.__scrolledToEnd ?? []).map(() => 'end')];
    },
  };
}

for (const [name, drop] of [
  ['one that still wants its row', false],
  ['one the reader took the view from', true],
] as const)
  test(`rows shrinking under a jump: the library’s own scroll to the end moves nothing for ${name}`, async () => {
    const at = await listed();
    at.handle.current.scrollToKey('e');
    await flush();
    if (drop) at.taken();
    await at.draw(['d', 'e']);
    (globalThis as any).__scrolledTo = (globalThis as any).__scrolledToEnd = undefined;
    await act(async () => flashCalls().jumps[0].fallBack());
    await flush();
    await act(async () => mock.timers.tick(300));
    await act(async () => mock.timers.tick(1));
    assert.deepEqual(at.moved(), []);
    assert.deepEqual(at.landed, drop ? [] : [100 - 96]);
  });

/** The follow hook's side of the loan, over a view whose sizes a test sets. */
async function lent(size: { content: number; view: number; y: number }, node = true) {
  const log: unknown[] = [];
  let api: any;
  const o = {
    leave: () => log.push('leave'),
    ref: { current: node ? { scrollTo: (to: { y: number }) => log.push(['scrollTo', to.y]) } : null },
    size: { current: size },
    last: { current: {} as unknown },
    publish: () => log.push('publish'),
    measure: () => log.push('measure'),
    scrolled: (why: string) => log.push(why),
  };
  function Probe() {
    api = useViewHold(o);
    return null;
  }
  const root = createRoot(document.createElement('div'));
  roots.push(root);
  await act(async () => root.render(createElement(Probe)));
  return { api, log, o, moves: () => log.filter(Array.isArray).map((entry: any) => entry[1]) };
}

for (const [name, size, y, to] of [
  ['inside the content', { content: 1000, view: 400, y: 0 }, 300, 300],
  ['past the end', { content: 1000, view: 400, y: 0 }, 900, 600],
  ['above the top', { content: 1000, view: 400, y: 0 }, -50, 0],
  ['in content shorter than the view', { content: 100, view: 400, y: 0 }, 50, 0],
  ['before the view is measured', { content: 1000, view: 0, y: 0 }, 900, 900],
  ['before the content is measured', { content: 0, view: 400, y: 0 }, 900, 900],
] as const)
  test(`a landing ${name} is cut to what the view can reach`, async () => {
    const at = await lent({ ...size });
    at.api.hold(() => {}).land(y, true);
    assert.deepEqual(at.moves(), [to]);
    assert.equal(at.o.size.current.y, to);
    assert.equal(at.api.held(), false);
  });

test('a hold that was taken back neither lands nor releases, and its holder is told once', async () => {
  const at = await lent({ content: 1000, view: 400, y: 0 }, false);
  let told = 0;
  const hold = at.api.hold(() => told++);
  assert.equal(at.api.held(), true);
  assert.equal(at.o.last.current, null, 'the last report is forgotten');
  at.api.take();
  at.api.take();
  assert.equal(told, 1);
  hold.land(10, false);
  hold.release();
  assert.deepEqual(at.log, ['leave']);
  const next = at.api.hold(() => {});
  next.release();
  assert.deepEqual(at.log, ['leave', 'leave', 'measure']);
  at.api.hold(() => {}).land(10, false);
});
