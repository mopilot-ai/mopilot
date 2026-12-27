// Older rows of the plain list are drawn as pages: each page is one View React Native detaches while it is off screen, a page far from the reader is an empty View of its measured height, the tail stays direct children, and a quote jump or Find reaches a row in a page that is not mounted by mounting its page first (list-pages 3.1).
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { withOutbox } from './support/phone/outbox-kit';
import { fakeDraft } from './support/phone/drafts';

const blocksPath = '../mobile/src/components/TranscriptBlocks';
const viewPath = '../mobile/src/remote/pageView';
const threadPath = '../mobile/src/screens/Thread';
const runwayPath = '../mobile/src/remote/useRunway';
const jumpsPath = '../mobile/src/components/QuoteJumps';
const { TranscriptBlocks } = await import(blocksPath);
const { createPageView } = await import(viewPath);
const { Thread } = await import(threadPath);
const { STEP_MS } = await import(runwayPath);
const { QUOTE_NOT_SHOWN } = await import(jumpsPath);
const g = globalThis as any;

const row = (key: string, role = 'assistant', text = `words ${key}`) => ({ type: 'row', row: { key, role, text } }) as any;
const PAGE_STYLE = '{"gap":8}';
const pagesOf = (host: Element) => [...host.querySelectorAll(`[data-style='${PAGE_STYLE}']`)] as HTMLElement[];
const farOf = (host: Element) => [...host.querySelectorAll(`[data-style^='{"height"']`)] as HTMLElement[];
const pause = (ms: number) => act(async () => new Promise<void>((resolve) => setTimeout(resolve, ms)));

async function mount(node: any) {
  document.body.replaceChildren();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  await flush();
  return { host, render: (next: any) => act(async () => root.render(next)), done: () => act(async () => root.unmount()) };
}
const list = (extra: object) =>
  createElement(TranscriptBlocks, { streamingKey: null, request: async () => ({}), chatId: 'x', imageOwner: 'x', ...extra });
/** What the page's layout reports to its parent: the place in the content and its height. */
const laidOut = (page: HTMLElement, y: number, height: number) => (page as any).__onLayout({ nativeEvent: { layout: { y, height } } });

const MOUNT_PAUSE = 400;
const OLD = [row('a'), row('b')];
const NEWER = [row('c'), row('d')];
const TAIL = [row('e'), row('f')];
const ALL = [...OLD, ...NEWER, ...TAIL];
const pages = [
  { key: 'a', blocks: OLD },
  { key: 'c', blocks: NEWER },
];

test('pages are Views of their own, clipped while off screen, and the tail is drawn after them as direct children', async () => {
  const t = await mount(list({ blocks: ALL, pages, tail: TAIL, phase: 'live' }));
  const found = pagesOf(t.host);
  assert.equal(found.length, 2);
  assert.ok(
    found.every((p) => p.getAttribute('data-clip') === 'true'),
    'detached while off screen',
  );
  assert.match(found[0].textContent!, /words awords b/);
  assert.match(found[1].textContent!, /words cwords d/);
  const tail = [...t.host.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent === 'words f')!;
  assert.equal(
    found.some((p) => p.contains(tail)),
    false,
    'the newest rows are not inside a page: their layout is a place in the content',
  );
  await t.done();
});

test('no pages: the blocks are drawn as they were, all direct children', async () => {
  const t = await mount(list({ blocks: ALL }));
  assert.equal(pagesOf(t.host).length, 0);
  assert.match(t.host.textContent!, /words awords bwords cwords dwords ewords f/);
  await t.done();
});

test('a page far from the reader is an empty View of the height it measured, and its rows come back when the reader is near', async () => {
  const view = createPageView();
  const t = await mount(list({ blocks: ALL, pages, tail: TAIL, view }));
  pagesOf(t.host).forEach((page, i) => laidOut(page, i * 600, 600));
  await act(async () => view.set(0, 800));
  assert.equal(farOf(t.host).length, 0, 'near: both are drawn');
  await act(async () => view.set(50000, 800));
  const far = farOf(t.host);
  assert.equal(far.length, 2);
  assert.equal(far[0].getAttribute('data-style'), '{"height":600}');
  assert.equal(far[0].children.length, 0);
  assert.doesNotMatch(t.host.textContent!, /words a/);
  assert.match(t.host.textContent!, /words e/, 'the tail is always there');
  await act(async () => view.set(100, 800));
  assert.equal(farOf(t.host).length, 0);
  assert.match(t.host.textContent!, /words awords b/);
  await t.done();
});

test('with VoiceOver on, no page is clipped or replaced', async () => {
  g.__phoneScreenReader = true;
  try {
    const view = createPageView();
    const t = await mount(list({ blocks: ALL, pages, tail: TAIL, view }));
    pagesOf(t.host).forEach((page, i) => laidOut(page, i * 600, 600));
    await act(async () => view.set(50000, 800));
    assert.equal(farOf(t.host).length, 0);
    assert.match(t.host.textContent!, /words awords b/);
    assert.ok(pagesOf(t.host).every((p) => p.getAttribute('data-clip') === 'false'));
    await t.done();
  } finally {
    g.__phoneScreenReader = undefined;
  }
});

test('the page that holds the row Find is on is tinted, carries its marker, and is never replaced', async () => {
  const view = createPageView();
  const marker = { current: null };
  const found = { key: 'b', marker };
  const t = await mount(list({ blocks: ALL, pages, tail: TAIL, view, found }));
  pagesOf(t.host).forEach((page, i) => laidOut(page, i * 600, 600));
  await act(async () => view.set(50000, 800));
  assert.equal(farOf(t.host).length, 1, 'the other page is far; the one with the row is not');
  assert.ok(marker.current, 'the marker is in the page');
  assert.match(t.host.textContent!, /words b/);
  await t.done();
});

test('rows of a page never report where a sent message is, and never fade in or glide', async () => {
  g.__phoneOnLayout = undefined;
  const sent = [row('u', 'user', 'old question'), row('a2')];
  const t = await mount(list({ blocks: [...sent, ...TAIL], pages: [{ key: 'u', blocks: sent }], tail: TAIL, phase: 'live' }));
  assert.equal(g.__phoneOnLayout, undefined, 'your newest message is in a page: it asks to be measured by nothing');
  assert.equal(pagesOf(t.host)[0].querySelectorAll('[data-entering]').length, 0, 'older rows are still when they are mounted');
  assert.ok(t.host.querySelectorAll('[data-entering]').length > 0, 'where the rows of the tail do enter');
  assert.equal(pagesOf(t.host)[0].querySelectorAll('[data-layout]').length, 0, 'and do not glide to make room');
  await t.done();
});

test('a page that joins above the tail does not make the tail rows glide, and the page is clipped once it has been drawn', async () => {
  const t = await mount(list({ blocks: TAIL, tail: TAIL, phase: 'live' }));
  await t.render(
    list({
      blocks: ALL,
      pages: [{ key: 'a', blocks: ALL.slice(0, 4) }],
      tail: TAIL,
      phase: 'live',
    }),
  );
  assert.equal(t.host.querySelectorAll('[data-layout]').length, 0, 'the rows under the page stay where the list puts them');
  assert.equal(pagesOf(t.host)[0].getAttribute('data-clip'), 'true', 'clipping is on from the second commit of a page');
  await t.done();
});

test('VoiceOver coming on while pages are drawn attaches every row and draws every page', async () => {
  const view = createPageView();
  const t = await mount(list({ blocks: ALL, pages, tail: TAIL, view }));
  pagesOf(t.host).forEach((page, i) => laidOut(page, i * 600, 600));
  await act(async () => view.set(50000, 800));
  assert.equal(farOf(t.host).length, 2);
  await act(async () => g.__phoneA11yChange.screenReaderChanged(true));
  assert.equal(farOf(t.host).length, 0);
  assert.ok(pagesOf(t.host).every((p) => p.getAttribute('data-clip') === 'false'));
  await t.done();
});

function flag(t: TestContext) {
  const was = process.env.EXPO_PUBLIC_MOPILOT_REPLY;
  process.env.EXPO_PUBLIC_MOPILOT_REPLY = '1';
  t.after(() => {
    process.env.EXPO_PUBLIC_MOPILOT_REPLY = was;
  });
}

const QUOTED = [row('q', 'user', 'first question'), row('r', 'assistant', 'the build failed'), row('s', 'assistant', 'filler')];
const ASK = row('w', 'user', '> the build failed\n\nwhy?');
const quote = (host: Element) =>
  host.querySelector('button[aria-label="Show quoted message: the build failed"]') as HTMLButtonElement | null;

test('a quote of a row held and not mounted mounts its page first, then scrolls to the row', async (t) => {
  flag(t);
  g.__phoneContentTop = 200;
  g.__alerts = [];
  const scrolled: object[] = [];
  const scroller = { current: { getInnerViewRef: () => ({}), scrollTo: (to: object) => scrolled.push(to) } };
  const held = [...QUOTED, ASK];
  const mounted: string[] = [];
  const Chat = ({ from }: { from: number }) =>
    list({
      blocks: held.slice(from),
      pages: from < 3 ? [{ key: held[from].row.key, blocks: held.slice(from, 3) }] : [],
      tail: [ASK],
      held: () => held,
      mount: (key: string) => mounted.push(key),
      scroller,
    });
  const v = await mount(createElement(Chat, { from: 3 }));
  assert.equal(v.host.textContent!.includes('the build failedwords'), false);
  await act(async () => quote(v.host)!.click());
  assert.deepEqual(mounted, ['r'], 'the page with the quoted row is asked for');
  assert.deepEqual(scrolled, [], 'the page is not there yet');
  await v.render(createElement(Chat, { from: 0 }));
  await pause(120);
  assert.deepEqual(scrolled, [{ y: 184, animated: true }], 'then it goes to the row');
  assert.equal(g.__alerts.length, 0);
  await v.done();
});

test('a quote of a row nobody holds, or one that did not mount, is said once', async (t) => {
  flag(t);
  g.__phoneContentTop = 200;
  g.__alerts = [];
  const scroller = { current: { getInnerViewRef: () => ({}), scrollTo: () => undefined } };
  const nobody = await mount(
    list({ blocks: [ASK], tail: [ASK], held: () => [ASK], mount: () => assert.fail('nothing to mount'), scroller }),
  );
  await act(async () => quote(nobody.host)!.click());
  assert.equal(g.__alerts.at(-1).message, QUOTE_NOT_SHOWN);
  await nobody.done();
  g.__alerts = [];
  let mounts = 0;
  const stuck = await mount(list({ blocks: [ASK], tail: [ASK], held: () => [...QUOTED, ASK], mount: () => mounts++, scroller }));
  await act(async () => quote(stuck.host)!.click());
  await pause(900);
  assert.equal(mounts, 1, 'asked once, not again for the retries');
  assert.equal(g.__alerts.length, 1);
  assert.equal(g.__alerts.at(-1).message, QUOTE_NOT_SHOWN);
  await stuck.done();
});

test('a quote of a row in a page far from the reader brings the page back, and waits for the row, not for a fixed time', async (t) => {
  flag(t);
  g.__phoneContentTop = 200;
  g.__alerts = [];
  const scrolled: object[] = [];
  const scroller = { current: { getInnerViewRef: () => ({}), scrollTo: (to: object) => scrolled.push(to) } };
  const view = createPageView();
  const mounted: string[] = [];
  const v = await mount(
    list({
      blocks: [...QUOTED, ASK],
      pages: [{ key: 'q', blocks: QUOTED }],
      tail: [ASK],
      view,
      held: () => [...QUOTED, ASK],
      mount: (key: string) => (mounted.push(key), view.pin('q')),
      scroller,
    }),
  );
  laidOut(pagesOf(v.host)[0], 0, 600);
  await act(async () => view.set(50000, 800));
  assert.equal(farOf(v.host).length, 1, 'the page is an empty View');
  await act(async () => quote(v.host)!.click());
  await pause(MOUNT_PAUSE);
  assert.deepEqual(mounted, ['r'], 'asked once');
  assert.equal(farOf(v.host).length, 0, 'the page is drawn again');
  assert.deepEqual(scrolled, [{ y: 184, animated: true }]);
  assert.equal(g.__alerts.length, 0);
  await act(async () => view.set(50100, 800));
  assert.equal(farOf(v.host).length, 1, 'the reader moved on: the page is far again');
  await v.done();
});

test('a quote goes to the message it quotes, not to an older one that says the same and is drawn', async (t) => {
  flag(t);
  g.__phoneContentTop = 200;
  g.__alerts = [];
  const scrolled: object[] = [];
  const scroller = { current: { getInnerViewRef: () => ({}), scrollTo: (to: object) => scrolled.push(to) } };
  const view = createPageView();
  const older = row('old', 'assistant', 'the build failed');
  const mounted: string[] = [];
  const v = await mount(
    list({
      blocks: [older, ...QUOTED, ASK],
      pages: [
        { key: 'old', blocks: [older] },
        { key: 'q', blocks: QUOTED },
      ],
      tail: [ASK],
      view,
      held: () => [older, ...QUOTED, ASK],
      mount: (key: string) => (mounted.push(key), view.pin('q')),
      scroller,
    }),
  );
  laidOut(pagesOf(v.host)[0], 0, 100);
  laidOut(pagesOf(v.host)[1], 50000, 600);
  await act(async () => view.set(0, 800));
  assert.equal(farOf(v.host).length, 1);
  await act(async () => quote(v.host)!.click());
  await pause(MOUNT_PAUSE);
  assert.deepEqual(mounted, ['r'], 'the newer message is the one asked for');
  assert.equal(scrolled.length, 1);
  await v.done();
});

const rowsOf = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `r${i}`, role: i % 2 === 0 ? 'user' : 'assistant', text: `row-${i}-end` }));
const shownCount = (host: HTMLElement) => (host.textContent!.match(/row-\d+-end/g) ?? []).length;

async function chat(n: number, edit: (rows: any[]) => any[] = (rows) => rows) {
  const host = document.createElement('div');
  document.body.replaceChildren(host);
  const root = createRoot(host);
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1 }),
    onEvent: () => () => {},
    request: async (method: string) => {
      if (method === 'chat.follow')
        return { rev: 1, feedSeq: 0, session: { turn: 'idle', cards: [] }, itemsShape: 'rows', items: edit(rowsOf(n)) };
      return method === 'chat.read' ? { chatId: 'c', rows: [], more: false } : {};
    },
  };
  withOutbox(runtime);
  await act(async () => root.render(createElement(Thread, { runtime, chatId: 'c', back: () => {}, drafts: fakeDraft('') })));
  await flush();
  const scroll = (y: number, height = 800) => {
    const event = new Event('scroll');
    Object.assign(event, { contentOffset: { y }, layoutMeasurement: { height } });
    return act(async () => void document.querySelector('[scrolleventthrottle]')!.dispatchEvent(event));
  };
  return { host, scroll, done: () => act(async () => root.unmount()) };
}

test('a reader near the top has pages mounted ahead of them, and no more once two screens are above them', async () => {
  const t = await chat(400);
  const opened = shownCount(t.host);
  assert.equal(pagesOf(t.host).length, 0, 'a chat opens with its tail alone');
  await t.scroll(0);
  await pause(3 * STEP_MS + 100);
  const grown = pagesOf(t.host).length;
  assert.ok(grown >= 2, 'pages are mounted, a step apart');
  assert.ok(shownCount(t.host) > opened);
  await t.scroll(5000);
  await pause(STEP_MS + 100);
  const settled = pagesOf(t.host).length;
  await pause(2 * STEP_MS + 100);
  assert.equal(pagesOf(t.host).length, settled, 'two screens above the reader: enough');
  await t.done();
});

test('a quote in a long chat mounts the pages down to its row, and brings back its page when the reader has gone far from it', async (t) => {
  flag(t);
  g.__phoneContentTop = 200;
  g.__phoneInner = {};
  g.__scrolledTo = [];
  g.__alerts = [];
  const h = await chat(400, (rows) =>
    rows.map((r, i) => (i === 3 ? { ...r, text: 'the build failed' } : i === 398 ? { ...r, text: '> the build failed\n\nwhy?' } : r)),
  );
  assert.equal(pagesOf(h.host).length, 0);
  await act(async () => quote(h.host)!.click());
  await pause(MOUNT_PAUSE);
  assert.ok(pagesOf(h.host).length > 1, 'the held rows between the quote and the tail are pages');
  assert.deepEqual(g.__scrolledTo, [{ y: 184, animated: true }], 'it went to the row');
  pagesOf(h.host).forEach((page, i) => laidOut(page, i * 600, 600));
  await h.scroll(60000);
  assert.equal(pagesOf(h.host).length, 0, 'every page is far from the reader now');
  await act(async () => quote(h.host)!.click());
  await pause(MOUNT_PAUSE);
  assert.equal(g.__scrolledTo.length, 2, 'the page of the quoted row came back and the jump went to it');
  assert.equal(g.__alerts.length, 0);
  await h.done();
  g.__phoneInner = undefined;
});

test('a quote whose row cannot be measured is tried again while its page lays out, then said once', async (t) => {
  flag(t);
  g.__alerts = [];
  g.__phoneContentTop = undefined;
  const scroller = { current: { getInnerViewRef: () => ({}), scrollTo: () => undefined } };
  const v = await mount(list({ blocks: [...QUOTED, ASK], tail: [...QUOTED, ASK], scroller }));
  await act(async () => quote(v.host)!.click());
  assert.equal(g.__alerts.length, 1, 'a row measured at once that cannot be is said at once');
  await v.done();
  g.__alerts = [];
  const held = () => [...QUOTED, ASK];
  const far = await mount(list({ blocks: [ASK], tail: [ASK], held, mount: () => undefined, scroller }));
  await act(async () => quote(far.host)!.click());
  await far.render(list({ blocks: [...QUOTED, ASK], tail: [...QUOTED, ASK], held, mount: () => undefined, scroller }));
  await pause(200);
  assert.equal(g.__alerts.length, 0, 'the row is drawn but cannot be placed yet: tried again');
  await pause(900);
  assert.equal(g.__alerts.length, 1);
  assert.equal(g.__alerts.at(-1).message, QUOTE_NOT_SHOWN);
  await far.done();
});
