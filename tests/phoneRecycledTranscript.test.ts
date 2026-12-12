// The chat drawn by the recycled list: every row the phone holds is the list's data (no window), rows are typed for recycling, the Changes chip is drawn over the list with an inset, scroll reports of the list moving itself do not re-follow, and Find and quote jumps go by index.
import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, createElement, createRoot, flush, inputText } from './support/phone/component-kit';
import { withOutbox } from './support/phone/outbox-kit';
import { fakeDraft } from './support/phone/drafts';
import { scripted } from './support/phone/m3';

const feedPath = '../mobile/src/presentation/followFeed';
const { FRAME_MS } = await import(feedPath);

// the stand-in imports react-native, which the phone test hooks resolve: it is loaded after them
const flashPath = './support/phone/flash-list';
const { flashCalls, resetFlashCalls } = await import(flashPath);
const threadPath = '../mobile/src/screens/Thread';
const flagPath = '../mobile/src/presentation/recycledList';
const transcriptPath = '../mobile/src/components/RecycledTranscript';
const { Thread } = await import(threadPath);
const { setRecycledList } = await import(flagPath);
const { itemType, JUMP_REST } = await import(transcriptPath);
const jumpPath = '../mobile/src/components/recycledJump';
const { FIND_LEAD } = await import(jumpPath);

const rowsOf = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `r${i}`, role: i % 2 === 0 ? 'user' : 'assistant', text: `row-${i}-end` }));
const shownCount = (host: HTMLElement) => (host.textContent!.match(/row-\d+-end/g) ?? []).length;
const g = globalThis as any;

const roots: any[] = [];
afterEach(async () => {
  setRecycledList(false);
  resetFlashCalls();
  mock.timers.reset();
  for (const root of roots.splice(0)) await act(async () => root.unmount());
});

async function mount(n: number, extra: object = {}) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1 }),
    onEvent: () => () => {},
    request: async (method: string) =>
      method === 'chat.follow' ? { rev: 1, feedSeq: 0, session: { turn: 'idle', cards: [] }, itemsShape: 'rows', items: rowsOf(n) } : {},
  };
  withOutbox(runtime);
  await act(async () => root.render(createElement(Thread, { runtime, chatId: 'c', back: () => {}, drafts: fakeDraft(''), ...extra })));
  await flush();
  return { host, root };
}

test('off, the chat is drawn by the plain list, on the window it always had: the newest 120 blocks and no recycled list', async () => {
  const { host } = await mount(300);
  assert.equal(flashCalls().props, null, 'the recycled list was not drawn');
  assert.equal(shownCount(host), 120, 'only the window is mounted');
});

test('off, every row makes room with a glide; only the recycled list holds the glide to the last three', async () => {
  const { host } = await mount(40);
  const gliding = () => host.querySelectorAll('[data-layout]').length;
  const plain = gliding();
  assert.ok(plain >= 40, `every row of the plain list glides (${plain})`);
  await act(async () => setRecycledList(true));
  await flush();
  assert.equal(plain - gliding(), 37, 'the recycled list: the last three rows only');
});

test('on, every row the phone holds is the list’s data, and the list is told what each is for recycling', async () => {
  setRecycledList(true);
  const { host } = await mount(300);
  const props = flashCalls().props!;
  assert.equal(props.data.length, 300, 'no window: the list mounts what is on screen');
  assert.equal(shownCount(host), 300, 'the stand-in draws them all');
  assert.equal(props.getItemType(props.data[0], 0), 'you');
  assert.equal(props.getItemType(props.data[1], 1), 'agent');
  assert.equal(
    props.keyExtractor(props.data[7], 7),
    props.data[7].row.key,
    'a row keeps its key, so a recycled cell is told apart by identity',
  );
  assert.equal(props.maintainVisibleContentPosition.startRenderingFromBottom, true);
  assert.equal(props.maintainVisibleContentPosition.disabled, false, 'no pin is live');
});

test('rows of every kind have a type of their own, so a cell is reused by its own kind', () => {
  const row = (role: string, optimistic = false) => ({ type: 'row', row: { key: 'k', role, text: 't', optimistic } });
  assert.equal(itemType({ type: 'run', key: 'r', steps: [], summary: '', running: false }), 'run');
  assert.equal(itemType(row('user', true)), 'sent');
  assert.equal(itemType(row('liveUser')), 'you');
  assert.equal(itemType(row('assistant')), 'agent');
  assert.equal(itemType(row('notice')), 'other');
});

test('the switch redraws an open chat: flipped on, the recycled list takes the rows; flipped off, the window does', async () => {
  const { host } = await mount(300);
  assert.equal(flashCalls().props, null);
  await act(async () => setRecycledList(true));
  await flush();
  assert.equal(flashCalls().props!.data.length, 300);
  resetFlashCalls();
  await act(async () => setRecycledList(false));
  await flush();
  assert.equal(flashCalls().props, null);
  assert.equal(shownCount(host), 120, 'the same window as a chat that never saw the switch');
});

test('the list’s scroll node is the one the follow hook scrolls, and the rows are separated, headed and footed', async () => {
  setRecycledList(true);
  await mount(40);
  const props = flashCalls().props!;
  assert.equal(typeof props.renderScrollComponent, 'object', 'a scroll component that hands its node to the follow hook');
  assert.ok(props.ItemSeparatorComponent, 'the 8 points between rows');
  assert.ok(props.ListHeaderComponent && props.ListFooterComponent);
  assert.equal(props.contentContainerStyle.paddingBottom >= 0, true);
  assert.equal(props.keyboardShouldPersistTaps, 'handled');
});

test('the list’s scroll handlers are the gated ones: the follow hook hears the reports, a reader’s touch is told to it', async () => {
  setRecycledList(true);
  await mount(60);
  const props = flashCalls().props!;
  for (const name of ['onScroll', 'onTouchStart', 'onScrollBeginDrag', 'onScrollEndDrag', 'onMomentumScrollEnd', 'onContentSizeChange'])
    assert.equal(typeof props[name], 'function', name);
  // a report at the end of a followed chat reaches the hook (it is not dropped by the gate)
  await act(async () =>
    props.onScroll({ nativeEvent: { contentOffset: { y: 400 }, contentSize: { height: 1000 }, layoutMeasurement: { height: 600 } } }),
  );
});

test('the recycled list is told of a scroll half as often as the plain one', async () => {
  const { host } = await mount(40);
  const plain = host.querySelector('[data-scrollview]')!;
  assert.equal(plain.getAttribute('scrolleventthrottle'), '32');
  await act(async () => setRecycledList(true));
  await flush();
  assert.equal(flashCalls().props!.scrollEventThrottle, 64, 'each report costs the recycled list a render pass');
});

const diff = { files: [{ path: 'a.ts', added: 12, removed: 3 }], total: 1, omitted: 0, truncated: false };

test('the Changes chip is drawn over the recycled list, in a layer of its own, and under the plain list it is where it always was', async () => {
  const withChanges = async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    const runtime: any = {
      snapshot: () => ({ selectedPair: 'p', generation: 1 }),
      onEvent: () => () => {},
      request: async (method: string) =>
        method === 'chat.follow'
          ? { rev: 1, feedSeq: 0, session: { turn: 'idle', cards: [] }, itemsShape: 'rows', items: rowsOf(20) }
          : method === 'diff.list'
            ? diff
            : {},
    };
    withOutbox(runtime);
    await act(async () =>
      root.render(createElement(Thread, { runtime, chatId: 'c', back: () => {}, drafts: fakeDraft(''), review: () => {} })),
    );
    await flush();
    await flush();
    return host;
  };
  const chip = (host: HTMLElement) => host.querySelector('[aria-label^="Changes, 12 added"]') as HTMLElement | null;
  const overlaid = (el: HTMLElement | null) => {
    for (let up = el?.parentElement; up; up = up.parentElement)
      if ((up.getAttribute('data-style') ?? '').includes('"position":"absolute"')) return true;
    return false;
  };
  const plain = await withChanges();
  assert.ok(chip(plain), 'the chip shows for a chat with changes');
  assert.equal(overlaid(chip(plain)), false, 'plain list: in the column under the list');
  for (const root of roots.splice(0)) await act(async () => root.unmount());
  setRecycledList(true);
  const recycled = await withChanges();
  assert.ok(chip(recycled));
  assert.equal(overlaid(chip(recycled)), true, 'recycled list: over the list’s bottom edge');
});

test('the recycled list’s chip layer reports its own height, so the list keeps that much room under its last row', async () => {
  setRecycledList(true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1 }),
    onEvent: () => () => {},
    request: async (method: string) =>
      method === 'chat.follow'
        ? { rev: 1, feedSeq: 0, session: { turn: 'idle', cards: [] }, itemsShape: 'rows', items: rowsOf(20) }
        : method === 'diff.list'
          ? diff
          : {},
  };
  withOutbox(runtime);
  await act(async () =>
    root.render(createElement(Thread, { runtime, chatId: 'c', back: () => {}, drafts: fakeDraft(''), review: () => {} })),
  );
  await flush();
  await flush();
  const chipButton = host.querySelector('[aria-label^="Changes, 12 added"]') as HTMLElement | null;
  assert.ok(chipButton, 'the chip shows');
  let layer: any = chipButton!.parentElement;
  while (layer && !(layer.getAttribute('data-style') ?? '').includes('"position":"absolute"')) layer = layer.parentElement;
  assert.equal(typeof layer?.__onLayout, 'function', 'the overlay layer, found by its absolute style, reports its own layout');
  await act(async () => layer.__onLayout({ nativeEvent: { layout: { height: 54 } } }));
  await flush();
  assert.equal(flashCalls().props!.contentContainerStyle.paddingBottom >= 54, true, 'the list keeps the chip’s height under its last row');
});

test('a jump by key goes to the block that holds the row, by index, under the list’s top; a row not held is refused', async () => {
  const handle = { current: null as any };
  const scroller = { current: null as any };
  const blocks = [
    { type: 'row', row: { key: 'a', role: 'user', text: 'one' } },
    { type: 'run', key: 'r', steps: [{ key: 's1', role: 'step', text: 's' }], summary: '', running: false },
    { type: 'row', row: { key: 'b', role: 'assistant', text: 'two' } },
  ];
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  const { RecycledTranscript } = await import(transcriptPath);
  await act(async () =>
    root.render(
      createElement(RecycledTranscript, {
        blocks,
        streamingKey: null,
        request: async () => ({}),
        chatId: 'c',
        scroller,
        imageOwner: 'c',
        header: null,
        footer: null,
        scrollProps: {},
        contentStyle: { padding: 16 },
        inset: 0,
        pinned: true,
        following: () => true,
        handle,
        holdView: () => ({ land: () => {}, release: () => {} }),
      }),
    ),
  );
  await flush();
  assert.equal(handle.current.scrollToKey('b'), true);
  await flush();
  await act(async () => flashCalls().jumps[0].resolve());
  await flush();
  assert.equal(handle.current.scrollToKey('s1', false), true, 'a step is held by its run');
  await flush();
  assert.deepEqual(flashCalls().scrollToIndex, [
    { index: 2, animated: true, viewPosition: 0, viewOffset: -FIND_LEAD },
    { index: 1, animated: false, viewPosition: 0, viewOffset: -FIND_LEAD },
  ]);
  assert.equal(handle.current.scrollToKey('gone'), false);
  assert.equal(flashCalls().props!.maintainVisibleContentPosition.disabled, true, 'a live pin turns the hold off');
  assert.ok(scroller.current, 'the follow hook got the list’s scroll node');
});

test('a quote in the recycled list goes to the message it quotes by index, and says so when it is not held', async () => {
  const prior = process.env.EXPO_PUBLIC_MOPILOT_REPLY;
  process.env.EXPO_PUBLIC_MOPILOT_REPLY = '1';
  try {
    const blocksPath = '../mobile/src/components/TranscriptBlocks';
    const { TranscriptProviders, useBlockRenderer } = await import(blocksPath);
    const row = (key: string, role: string, text: string) => ({ type: 'row', row: { key, role, text } });
    const blocks = [
      row('a', 'user', 'first question'),
      row('b', 'assistant', 'the build failed'),
      row('c', 'user', '> the build failed\n\n> never said\n\nwhy?'),
    ];
    const went: number[] = [];
    function Chat() {
      const render = useBlockRenderer({ blocks, streamingKey: null, recycled: true });
      return createElement(
        TranscriptProviders,
        { blocks, request: async () => ({}), chatId: 'x', imageOwner: 'x', jump: (index: number) => went.push(index) },
        blocks.map(render),
      );
    }
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    await act(async () => root.render(createElement(Chat)));
    await flush();
    const quote = (words: string) => host.querySelector(`button[aria-label="Show quoted message: ${words}"]`) as HTMLButtonElement | null;
    g.__alerts = [];
    await act(async () => quote('the build failed')!.click());
    assert.deepEqual(went, [1], 'the block of the reply above, by its index, with no row measured');
    await act(async () => quote('never said')!.click());
    assert.deepEqual(went, [1]);
    assert.equal(g.__alerts.length, 1, 'a quote that is not among the rows held is said');
  } finally {
    process.env.EXPO_PUBLIC_MOPILOT_REPLY = prior;
  }
});

test('in the recycled list, Find jumps through the list handle by index and never measures a node for it', async () => {
  const prior = process.env.EXPO_PUBLIC_MOPILOT_FIND_IN_CHAT;
  process.env.EXPO_PUBLIC_MOPILOT_FIND_IN_CHAT = '1';
  try {
    setRecycledList(true);
    await mount(5);
    await click('Chat menu');
    await click('Find');
    await act(async () => inputText('Find in chat', 'row-3-end'));
    await flush();
    assert.deepEqual(
      flashCalls().scrollToIndex.at(-1),
      { index: 3, animated: true, viewPosition: 0, viewOffset: -FIND_LEAD },
      'the match went to its block by index, through the handle',
    );
  } finally {
    process.env.EXPO_PUBLIC_MOPILOT_FIND_IN_CHAT = prior;
  }
});

test('a quote tapped in the recycled chat jumps through the same owner and rests just under the top', async () => {
  const prior = process.env.EXPO_PUBLIC_MOPILOT_REPLY;
  process.env.EXPO_PUBLIC_MOPILOT_REPLY = '1';
  try {
    const { RecycledTranscript } = await import(transcriptPath);
    const row = (key: string, role: string, text: string) => ({ type: 'row', row: { key, role, text } });
    const blocks = [row('a', 'assistant', 'the build failed'), row('b', 'user', '> the build failed\n\nwhy?')];
    const landed: number[] = [];
    g.__flashModel = { first: 24, row: 100, extra: 0 };
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    await act(async () =>
      root.render(
        createElement(RecycledTranscript, {
          blocks,
          streamingKey: null,
          request: async () => ({}),
          chatId: 'c',
          scroller: { current: null },
          imageOwner: 'c',
          header: null,
          footer: null,
          scrollProps: { onScroll: () => {} },
          contentStyle: { padding: 16 },
          inset: 0,
          pinned: false,
          following: () => true,
          handle: { current: null },
          holdView: () => ({ land: (y: number) => landed.push(y), release: () => {} }),
        }),
      ),
    );
    await flush();
    await act(async () => (host.querySelector('button[aria-label="Show quoted message: the build failed"]') as HTMLButtonElement).click());
    await flush();
    assert.deepEqual(flashCalls().scrollToIndex, [{ index: 0, animated: true, viewPosition: 0, viewOffset: -JUMP_REST }]);
    await act(async () => flashCalls().jumps[0].resolve());
    await flush();
    assert.deepEqual(landed, [24 - JUMP_REST]);
  } finally {
    g.__flashModel = undefined;
    process.env.EXPO_PUBLIC_MOPILOT_REPLY = prior;
  }
});

test('while a turn runs, the recycled list’s live reply still reveals in place, the same as the plain list', async () => {
  mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 4_000_000 });
  setRecycledList(true);
  const follow = {
    rev: 1,
    feedSeq: 0,
    session: { turn: 'running', cards: [] },
    itemsShape: 'items',
    history: [{ role: 'user', text: 'Go' }],
    liveTurn: { id: 't1', status: 'running' },
    items: [{ id: 'r', type: 'agentMessage', text: 'Intro.' }],
  };
  const rig = scripted((m) => (m === 'chat.follow' ? follow : undefined));
  const listeners = new Set<(e: unknown) => void>();
  rig.runtime.onEvent = (f: any) => (listeners.add(f), () => listeners.delete(f));
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () => root.render(createElement(Thread, { runtime: rig.runtime, chatId: 'c', back: () => {}, drafts: fakeDraft('') })));
  await flush();
  assert.match(host.textContent!, /Intro\./);
  await act(async () => {
    listeners.forEach((l) =>
      l({ kind: 'event', chatId: 'c', ev: 'items.delta', feedSeq: 1, itemId: 'r', field: 'text', text: '\n\nThe second block is half' }),
    );
    mock.timers.tick(FRAME_MS + 4);
  });
  for (let i = 0; i < 20; i++) await act(async () => mock.timers.tick(50));
  assert.match(host.textContent!, /second block/, 'the recycled list’s row reveals the delta too, without waiting for the block to finish');
});
