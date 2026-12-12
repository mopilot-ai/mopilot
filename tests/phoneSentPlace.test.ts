// What a bubble reports of its place goes through the list it is in: unchanged in the plain list; a recycled cell or footer adds where it starts, tells it again when that moves, and forgets a bubble that is gone.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot } from './support/phone/component-kit';

const placePath = '../mobile/src/remote/sentPlace';
const originPath = '../mobile/src/sendOrigin';
const bubblePath = '../mobile/src/components/SentBubble';
const queuedPath = '../mobile/src/components/QueuedMessages';
const v2Path = '../mobile/src/ui/composer/QueuedMessagesV2';
const blocksPath = '../mobile/src/components/TranscriptBlocks';
const transcriptPath = '../mobile/src/components/RecycledTranscript';
const flashPath = './support/phone/flash-list';
const { SentPlaceContext } = await import(placePath);
const { watchSentTop } = await import(originPath);
const { SentBubble } = await import(bubblePath);
const { QueuedMessages } = await import(queuedPath);
const { QueuedMessagesV2 } = await import(v2Path);
const { RowBlock } = await import(blocksPath);
const { RecycledTranscript } = await import(transcriptPath);
// the stand-in imports react-native, which the phone test hooks resolve: it is loaded after them
const { flashCalls, resetFlashCalls } = await import(flashPath);

const roots: any[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount());
});

const g = globalThis as any;

async function render(element: unknown) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  const draw = (next: unknown) => act(async () => root.render(next as any));
  g.__phoneOnLayout = undefined;
  await draw(element);
  const layOut = () =>
    act(async () => {
      const event = { nativeEvent: { layout: { y: 5, height: 10, width: 10 } } };
      for (const el of host.querySelectorAll('div') as any) el.__onLayout?.(event);
      // an animated view (a row of the transcript) hands its own to the test
      g.__phoneOnLayout?.(event);
    });
  return { draw, layOut };
}

function listen() {
  const heard: [number, boolean][] = [];
  const stop = watchSentTop((y: number, refine?: boolean) => heard.push([y, !!refine]));
  return { heard, stop };
}

const items = [{ id: 'q', text: 'hello', status: 'queued', chatId: 'c', attachments: [] }];
const noop = () => {};
const row = { key: 'r', role: 'user', text: 'hello' };
const cases: [string, unknown, boolean][] = [
  ['the sent bubble', createElement(SentBubble, { id: 's', text: 'hello' }), false],
  ['the queued bubble', createElement(QueuedMessages, { items, cancel: noop, retry: noop }), false],
  ['the new queued bubble', createElement(QueuedMessagesV2, { items, cancel: noop, retry: noop }), false],
  [
    'your last row',
    createElement(RowBlock, { row, fade: false, hold: false, still: true, reportsTop: true, streaming: false, glide: false }),
    true,
  ],
];

for (const [name, element, refine] of cases)
  test(`${name} reports its place as the list it is in reads it`, async () => {
    const plain = listen();
    await (await render(element)).layOut();
    plain.stop();
    assert.ok(plain.heard.length > 0, 'the plain list hears it');
    assert.ok(plain.heard.every(([, r]) => r === refine));
    const said: [number, boolean][] = [];
    const list = { say: (_token: object, y: number, r?: boolean) => said.push([y, !!r]), drop: noop };
    await (await render(createElement(SentPlaceContext.Provider, { value: list }, element as any))).layOut();
    assert.deepEqual(said, plain.heard, 'a list of its own is told, not the pin');
  });

const block = (key: string) => ({ type: 'row', row: { key, role: 'user', text: key } });
const props = (blocks: unknown[], footer: unknown = null) => ({
  blocks,
  streamingKey: null,
  request: async () => ({}),
  chatId: 'c',
  scroller: { current: null },
  imageOwner: 'c',
  header: null,
  footer,
  scrollProps: {},
  contentStyle: {},
  inset: 0,
  pinned: false,
  following: () => true,
  handle: { current: null },
});

test('a recycled cell adds where its block starts, tells it again when that moves, and stops when the bubble or the block is gone', async () => {
  const heard = listen();
  const blocks = [block('a'), block('b'), block('c')];
  const { draw } = await render(createElement(RecycledTranscript, props(blocks)));
  const list = () => flashCalls().props!;
  const place = () => list().renderItem({ item: blocks[2], index: 2 }).props.value;
  const cell = place();
  assert.equal(place(), cell, 'a cell keeps its place object, so its rows are not drawn again');
  const mine = {};
  try {
    cell.say(mine, 5);
    assert.deepEqual(heard.heard, [], 'the list has no layout for the cell yet');
    g.__flashModel = { first: 24, row: 100, extra: 0 };
    const commit = () => act(async () => list().onCommitLayoutEffect());
    await commit();
    assert.deepEqual(heard.heard.splice(0), [[229, false]]);
    await commit();
    assert.deepEqual(heard.heard.splice(0), [], 'nothing moved');
    await draw(createElement(RecycledTranscript, props(blocks.slice(1))));
    assert.deepEqual(heard.heard.splice(0), [[129, false]], 'a row above went away');
    cell.drop({});
    g.__flashModel.above = 10;
    await commit();
    assert.deepEqual(heard.heard.splice(0), [[139, false]], 'another bubble leaving does not forget this one');
    cell.drop(mine);
    g.__flashModel.above = 20;
    await commit();
    assert.deepEqual(heard.heard.splice(0), []);
    cell.say(mine, 5, true);
    assert.deepEqual(heard.heard.splice(0), [[149, true]]);
    await draw(createElement(RecycledTranscript, props([block('a')])));
    assert.deepEqual(heard.heard.splice(0), [], 'the block is gone');
    const footer = list().ListFooterComponent.props.value;
    footer.say(mine, 5);
    assert.deepEqual(heard.heard.splice(0), [[149, false]], 'the footer starts where the rows end');
    await act(async () => roots.pop().unmount());
    footer.say(mine, 7);
    assert.deepEqual(heard.heard.splice(0), [], 'no list, nothing to say');
  } finally {
    heard.stop();
    g.__flashModel = undefined;
    resetFlashCalls();
  }
});

for (const [name, Queue] of [
  ['the queued bubble', QueuedMessages],
  ['the new queued bubble', QueuedMessagesV2],
] as const)
  test(`${name} that left the footer is not told again`, async () => {
    const dropped: object[] = [];
    const list = { say: noop, drop: (token: object) => dropped.push(token) };
    const queue = (held: unknown[]) =>
      createElement(SentPlaceContext.Provider, { value: list }, createElement(Queue as any, { items: held, cancel: noop, retry: noop }));
    const { draw } = await render(queue(items));
    assert.equal(dropped.length, 0);
    await draw(queue([]));
    assert.equal(dropped.length, 1);
  });

test('the list is given the scroll node itself in all but its own scroll to the end, and that only while no send is held', async () => {
  const scroller = { current: null as any };
  const at = (pinned: boolean) => createElement(RecycledTranscript, { ...props([]), scroller, pinned });
  const { draw } = await render(at(false));
  try {
    const node = scroller.current;
    node.native = 'view';
    const given = flashCalls().scrollView!();
    assert.notEqual(given, node);
    assert.equal(given.native, 'view');
    g.__scrolledTo = g.__scrolledToEnd = undefined;
    given.scrollTo({ y: 3 });
    given.scrollToEnd({ animated: false });
    assert.deepEqual([g.__scrolledTo, g.__scrolledToEnd], [[{ y: 3 }], [{ animated: false }]]);
    await draw(at(true));
    g.__scrolledToEnd = undefined;
    flashCalls().scrollView!().scrollToEnd({ animated: false });
    assert.equal(g.__scrolledToEnd, undefined);
    scroller.current.scrollToEnd({ animated: false });
    assert.equal(g.__scrolledToEnd.length, 1, 'the follow hook’s own scroll is not held back');
  } finally {
    g.__scrolledTo = g.__scrolledToEnd = undefined;
    resetFlashCalls();
  }
});
