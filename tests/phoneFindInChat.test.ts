// Find in a phone chat (#6151 G6): only a build with the flag offers it; it goes to the newest match, steps through them, mounts a row the window had left out, and reads earlier messages when asked.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, createElement, createRoot, flush, inputText } from './support/phone/component-kit';
import { withOutbox } from './support/phone/outbox-kit';
import { fakeDraft } from './support/phone/drafts';

const threadPath = '../mobile/src/screens/Thread';
const barPath = '../mobile/src/components/FindBar';
const { Thread } = await import(threadPath);
const { FindBar, HUNT_PAGES } = await import(barPath);
const g = globalThis as any;

const mounted: any[] = [];
async function unmountAll() {
  for (const old of mounted.splice(0)) await act(async () => old.unmount());
  document.body.replaceChildren();
}
afterEach(async () => {
  await unmountAll();
  delete process.env.EXPO_PUBLIC_MOPILOT_FIND_IN_CHAT;
  delete process.env.EXPO_PUBLIC_MOPILOT_REPLY;
  g.__phoneContentTop = undefined;
  g.__phoneInner = undefined;
  g.__scrolledTo = undefined;
});
async function draw(element: any) {
  await unmountAll();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push(root);
  await act(async () => root.render(element));
  await flush();
  return { host, root };
}

type Page = { rows: object[]; more: boolean; omitted?: boolean } | Error | Promise<unknown>;
function rig(items: object[], pages: Page[] = []) {
  const reads: any[] = [];
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1 }),
    onEvent: () => () => {},
    request: async (method: string, params: any) => {
      if (method === 'chat.follow') return { rev: 1, feedSeq: 0, session: { turn: 'idle', cards: [] }, itemsShape: 'rows', items };
      if (method === 'chat.read') {
        reads.push(params);
        const page = pages.shift() ?? { rows: [], more: false };
        if (page instanceof Error) throw page;
        return page;
      }
      return {};
    },
  };
  withOutbox(runtime);
  return { runtime, reads };
}
const ITEMS = [
  { id: 'r10', role: 'user', text: 'why is the login test flaky' },
  { id: 'r11', role: 'step', text: 'Ran npm test flaky' },
  { id: 'r12', role: 'assistant', text: 'It is flaky because of a timer.' },
];
const chat = async (runtime: any, chatId = 'c') => draw(createElement(Thread, { runtime, chatId, back: () => {}, drafts: fakeDraft('') }));
const counter = (host: Element) => /\d+\/\d+/.exec(host.textContent!)?.[0];
const type = async (term: string) => {
  await inputText('Find in chat', term);
  await flush();
};
const openFind = async () => {
  await click('Chat menu');
  await click('Find');
};
const button = (label: string) => document.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;

test('a Find match keeps the native quote target mounted and both actions scroll the same transcript', async () => {
  process.env.EXPO_PUBLIC_MOPILOT_FIND_IN_CHAT = '1';
  process.env.EXPO_PUBLIC_MOPILOT_REPLY = '1';
  g.__phoneContentTop = 400;
  g.__phoneInner = {};
  const text = 'Original cedar report';
  const { host } = await chat(
    rig([
      { id: 'earlier', role: 'assistant', text },
      { id: 'later', role: 'user', text: `> ${text}\n\nFollowing up.` },
    ]).runtime,
  );
  const nativeRow = [...host.querySelectorAll('span')].find((el) => el.textContent === text);
  assert.ok(nativeRow);
  await openFind();
  await type('cedar');
  await click('Previous match');
  assert.ok(host.contains(nativeRow));
  assert.deepEqual(g.__scrolledTo.at(-1), { y: 304, animated: true });
  for (const el of host.querySelectorAll('div')) {
    (el as any).measureLayout = (_to: unknown, done: (x: number, y: number) => void) => {
      assert.equal(el.textContent, text, 'quote measures the original row, not its search marker');
      done(0, 450);
    };
  }
  await click(`Show quoted message: ${text}`);
  assert.deepEqual(g.__scrolledTo.at(-1), { y: 434, animated: true });
});

test('a build without the flag offers no Find and draws nothing of it', async () => {
  const { host } = await chat(rig(ITEMS).runtime);
  await click('Chat menu');
  assert.equal(
    [...document.querySelectorAll('button')].some((b) => b.textContent === 'Find'),
    false,
  );
  assert.equal(host.querySelector('input[placeholder="Find in chat"]'), null);
});

test('Find goes to the newest match, steps both ways round, shows the words around it and scrolls there', async () => {
  process.env.EXPO_PUBLIC_MOPILOT_FIND_IN_CHAT = '1';
  g.__phoneContentTop = 400;
  const { host } = await chat(rig(ITEMS, [{ rows: [], more: false }]).runtime);
  await openFind();
  assert.equal(counter(host), undefined, 'no count before a term');
  const row = [...host.querySelectorAll('span')].find((el) => el.textContent === ITEMS[2].text);
  assert.ok(row);
  await type('flaky');
  assert.equal(counter(host), '2/2', 'the step is not searched');
  assert.match(host.textContent!, /It is flaky because/);
  assert.ok(host.contains(row), 'selecting the match does not remount its message');
  assert.deepEqual(g.__scrolledTo.at(-1), { y: 304, animated: true });
  await click('Next match');
  assert.equal(counter(host), '1/2', 'round to the oldest');
  await click('Next match');
  assert.equal(counter(host), '2/2');
  await click('Previous match');
  assert.equal(counter(host), '1/2');
  // a row near the top is not scrolled to a negative place
  g.__phoneContentTop = 10;
  await click('Next match');
  await click('Previous match');
  assert.deepEqual(g.__scrolledTo.at(-1), { y: 0, animated: true });
  // a row that cannot be measured leaves the view where it is
  const before = g.__scrolledTo.length;
  g.__phoneContentTop = undefined;
  await click('Next match');
  assert.equal(g.__scrolledTo.length, before);
  await type('zebra');
  assert.equal(counter(host), '0/0');
  await click('Next match');
  assert.equal(counter(host), '0/0');
  await click('Close find');
  assert.equal(host.querySelector('input[placeholder="Find in chat"]'), null);
});

test('with nothing older loaded, Previous at the oldest match goes round to the newest', async () => {
  process.env.EXPO_PUBLIC_MOPILOT_FIND_IN_CHAT = '1';
  const { host } = await chat(rig(ITEMS, [{ rows: [], more: false }]).runtime);
  await openFind();
  await type('flaky');
  await click('Previous match');
  assert.equal(counter(host), '1/2');
  // the first ask finds the start of the chat
  await click('Previous match');
  await flush();
  assert.equal(button('Search earlier messages'), null);
  await click('Previous match');
  assert.equal(counter(host), '2/2');
});

test('Search earlier reads pages until an older match turns up and goes to it', async () => {
  process.env.EXPO_PUBLIC_MOPILOT_FIND_IN_CHAT = '1';
  const { runtime, reads } = rig(ITEMS, [
    { rows: [{ id: 'r8', role: 'assistant', text: 'nothing here' }], more: true },
    {
      rows: [
        { id: 'r6', role: 'user', text: 'first flaky report' },
        { id: 'r7', role: 'assistant', text: 'flaky seen' },
      ],
      more: true,
    },
  ]);
  const { host } = await chat(runtime);
  await openFind();
  await type('flaky');
  assert.equal(counter(host), '2/2');
  await click('Search earlier messages');
  await flush();
  await flush();
  assert.equal(reads.length, 2);
  assert.equal(counter(host), '2/4', 'the newest of what turned up');
  assert.match(host.textContent!, /flaky seen/);
});

test('with no match loaded, the keyboard search key reads earlier ones and says so when the chat has none', async () => {
  process.env.EXPO_PUBLIC_MOPILOT_FIND_IN_CHAT = '1';
  const { runtime, reads } = rig(ITEMS, [{ rows: [{ id: 'r9', role: 'user', text: 'old' }], more: false }]);
  const { host } = await chat(runtime);
  await openFind();
  await type('zebra');
  const field = host.querySelector('input[placeholder="Find in chat"]') as HTMLInputElement;
  await act(async () => {
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  if (!reads.length) await click('Search earlier messages');
  await flush();
  await flush();
  assert.equal(reads.length, 1);
  assert.match(host.textContent!, /No matches in this chat\./);
});

test('a search can be stopped, stops at the page limit, and says why a page failed', async () => {
  process.env.EXPO_PUBLIC_MOPILOT_FIND_IN_CHAT = '1';
  let release: (page: unknown) => void = () => {};
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  const first = rig(ITEMS, [waiting]);
  const one = await chat(first.runtime);
  await openFind();
  await type('zebra');
  await click('Search earlier messages');
  assert.match(one.host.textContent!, /Searching earlier messages…/);
  // asking again while one is under way starts no second one
  await click('Previous match');
  assert.equal(first.reads.length, 1);
  await click('Stop searching');
  assert.doesNotMatch(one.host.textContent!, /Searching earlier/);
  await act(async () => release({ rows: [{ id: 'r9', role: 'user', text: 'old' }], more: true }));
  await flush();
  assert.equal(first.reads.length, 1, 'a stopped search asks for no more');

  const pages = Array.from({ length: HUNT_PAGES + 2 }, (_, i) => ({ rows: [{ id: `p${i}`, role: 'user', text: 'old' }], more: true }));
  const many = rig(ITEMS, pages);
  await chat(many.runtime);
  await openFind();
  await type('zebra');
  await click('Search earlier messages');
  for (let i = 0; i < HUNT_PAGES + 3; i++) await flush();
  assert.equal(many.reads.length, HUNT_PAGES);
  assert.ok(button('Search earlier messages'), 'it can be asked again');

  const broken = rig(ITEMS, [new Error('Your computer is offline.')]);
  const three = await chat(broken.runtime);
  await openFind();
  await type('zebra');
  await click('Search earlier messages');
  await flush();
  assert.match(three.host.textContent!, /offline/i);
  assert.equal(broken.reads.length, 1);
});

test('a chat whose computer keeps the older messages says so', async () => {
  process.env.EXPO_PUBLIC_MOPILOT_FIND_IN_CHAT = '1';
  const { runtime } = rig(ITEMS, [{ rows: [], more: false, omitted: true }]);
  const { host } = await chat(runtime);
  await openFind();
  await type('zebra');
  await click('Search earlier messages');
  await flush();
  assert.match(host.textContent!, /Some earlier messages are only on your computer\./);
});

test('a match above the mounted rows is mounted, and another chat starts with Find closed', async () => {
  process.env.EXPO_PUBLIC_MOPILOT_FIND_IN_CHAT = '1';
  const items = Array.from({ length: 150 }, (_, i) => ({
    id: `r${i}`,
    role: i % 2 ? 'assistant' : 'user',
    text: i === 3 ? 'needle' : `row ${i}`,
  }));
  const { runtime } = rig(items);
  const { host, root } = await chat(runtime);
  await openFind();
  assert.doesNotMatch(host.textContent!, /row 5 |needle/);
  await type('needle');
  assert.equal(counter(host), '1/1');
  assert.match(host.textContent!, /row 149/);
  assert.ok(host.textContent!.split('needle').length > 2, 'in the bar and in the transcript');
  await act(async () => root.render(createElement(Thread, { runtime, chatId: 'other', back: () => {}, drafts: fakeDraft('') })));
  await flush();
  assert.equal(host.querySelector('input[placeholder="Find in chat"]'), null);
});

test('the bar measures against the list it scrolls, and does nothing while a chat has no list yet', async () => {
  const asked: unknown[] = [];
  const scrolled: unknown[] = [];
  const marker = { current: { measureLayout: (node: unknown, done: (x: number, y: number) => void) => (asked.push(node), done(0, 200)) } };
  const find = { shown: true, marker, setRow: () => {}, close: () => {} };
  const props = {
    find,
    rows: [{ key: 'k', role: 'user', text: 'one two one' }],
    thread: null,
    earlier: { more: null, omitted: false, busy: false, error: null, load: () => assert.fail('no thread to read from') },
    canPageBack: true,
    reveal: () => {},
  };
  const inner = {};
  await draw(
    createElement(FindBar, {
      ...props,
      scroller: { current: { getInnerViewRef: () => inner, scrollTo: (to: unknown) => scrolled.push(to) } },
    }),
  );
  await type('one');
  assert.equal(asked.at(-1), inner);
  assert.deepEqual(scrolled.at(-1), { y: 104, animated: true });
  await click('Previous match');
  await click('Previous match');
  await type('zebra');
  await click('Previous match');
  await draw(createElement(FindBar, { ...props, scroller: { current: null } }));
  const count = asked.length;
  await type('one');
  assert.equal(asked.length, count);
});

test('a late native match cannot scroll after a newer choice, close, or replacement list', async () => {
  const pending: Array<(x: number, y: number) => void> = [];
  const scrolled: unknown[] = [];
  const marker = { current: { measureLayout: (_: unknown, done: (x: number, y: number) => void) => pending.push(done) } };
  const list = () => ({ getInnerViewRef: () => ({}), scrollTo: (to: unknown) => scrolled.push(to) });
  const scroller = { current: list() };
  const find = { shown: true, marker, setRow: () => {}, close: () => {} };
  await draw(
    createElement(FindBar, {
      find,
      scroller,
      rows: [{ key: 'k', role: 'user', text: 'one two one' }],
      thread: null,
      earlier: { more: false, omitted: false, busy: false, error: null, load: () => assert.fail('not paging') },
      canPageBack: false,
      reveal: () => {},
    }),
  );
  await type('one');
  await click('Next match');
  pending[1](0, 200);
  pending[0](0, 300);
  assert.deepEqual(scrolled, [{ y: 104, animated: true }]);
  await click('Next match');
  await click('Close find');
  pending[2](0, 400);
  await type('two');
  scroller.current = list();
  pending[3](0, 500);
  await type('one');
  await unmountAll();
  pending[4](0, 600);
  assert.equal(scrolled.length, 1);
});
