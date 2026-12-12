// Reply to a whole message on the phone (EXPO_PUBLIC_MOPILOT_REPLY): the long-press menu and VoiceOver offer Reply where the chat has a composer, quoting the message's own words; a tap on a quote in your message goes to the newest message above that it was taken from, and says when it is not among those drawn. Off, nothing changes. Harness-neutral: it is words in the message.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';

const bubblePath = '../mobile/src/components/MessageBubble';
const menuPath = '../mobile/src/components/SelectText';
const contextPath = '../mobile/src/replyContext';
const blocksPath = '../mobile/src/components/TranscriptBlocks';
const jumpsPath = '../mobile/src/components/QuoteJumps';
const sendOriginPath = '../mobile/src/sendOrigin';
const { MessageBubble } = await import(bubblePath);
const { useMessageMenu } = await import(menuPath);
const { ReplyContext } = await import(contextPath);
const { TranscriptBlocks } = await import(blocksPath);
const { QUOTE_NOT_SHOWN } = await import(jumpsPath);
const { watchSentTop } = await import(sendOriginPath);
const g = globalThis as any;

function flag(t: TestContext, on: boolean) {
  const was = process.env.EXPO_PUBLIC_MOPILOT_REPLY;
  process.env.EXPO_PUBLIC_MOPILOT_REPLY = on ? '1' : '';
  t.after(() => {
    process.env.EXPO_PUBLIC_MOPILOT_REPLY = was;
  });
}

async function mount(node: any) {
  document.body.replaceChildren();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  await flush();
  return { host, done: () => act(async () => root.unmount()) };
}
const pressable = (host: Element) => [...host.querySelectorAll('button')].find((b: any) => b.__press?.onLongPress) as any;
const inChat = (asked: string[], node: any) => createElement(ReplyContext.Provider, { value: (words: string) => asked.push(words) }, node);

for (const [name, text, role, words] of [
  ['a reply', 'The **build** failed', 'assistant', 'The **build** failed'],
  ['your message that quoted', '> old words\n\nand why', 'user', 'and why'],
] as const)
  test(`${name} offers Reply first, which quotes its own words`, async (t) => {
    flag(t, true);
    const asked: string[] = [];
    const v = await mount(inChat(asked, createElement(MessageBubble, { role, text })));
    await act(async () => pressable(v.host).__press.onLongPress());
    assert.deepEqual(g.__actionSheet.options, ['Reply', 'Copy', 'Select Text', 'Cancel']);
    await act(async () => g.__actionSheet.pick(0));
    assert.deepEqual(asked, [words]);
    await v.done();
  });

test('off, or in a chat with no composer, there is no Reply', async (t) => {
  for (const [on, composer] of [
    [false, true],
    [true, false],
  ]) {
    flag(t, on);
    const bubble = createElement(MessageBubble, { role: 'assistant', text: 'Hi' });
    const v = await mount(composer ? inChat([], bubble) : bubble);
    await act(async () => pressable(v.host).__press.onLongPress());
    assert.deepEqual(g.__actionSheet.options, ['Copy', 'Select Text', 'Cancel']);
    await v.done();
  }
});

test('a streaming preview has Copy and Select Text but does not offer a permanent quote', async (t) => {
  flag(t, true);
  const v = await mount(inChat([], createElement(MessageBubble, { role: 'preview', text: 'Still writing the answer' })));
  await act(async () => pressable(v.host).__press.onLongPress());
  assert.deepEqual(g.__actionSheet.options, ['Copy', 'Select Text', 'Cancel']);
  await v.done();
});

test('VoiceOver has Reply beside Copy and Select Text', async (t) => {
  flag(t, true);
  const asked: string[] = [];
  let menu: any;
  const Probe = () => ((menu = useMessageMenu('words', () => 'words')), null);
  const v = await mount(inChat(asked, createElement(Probe)));
  assert.deepEqual(
    menu.a11y.accessibilityActions.map((a: any) => a.name),
    ['reply', 'copy', 'selectText'],
  );
  await act(async () => menu.a11y.onAccessibilityAction({ nativeEvent: { actionName: 'reply' } }));
  assert.deepEqual(asked, ['words']);
  await act(async () => menu.a11y.onAccessibilityAction({ nativeEvent: { actionName: 'copy' } }));
  await act(async () => menu.a11y.onAccessibilityAction({ nativeEvent: { actionName: 'selectText' } }));
  await v.done();
});

const row = (key: string, role: string, text: string) => ({ type: 'row', row: { key, role, text } });
const BLOCKS = [
  row('a', 'user', 'first question'),
  row('b', 'assistant', 'the build failed'),
  { type: 'run', key: 'r', steps: [], summary: 'Read 1 file', running: false },
  row('note', 'note', 'an informational row is not a possible quote source'),
  row('c', 'user', '> the build failed\n\n> never said\n\nwhy?'),
  row('d', 'assistant', 'the build failed because of a typo'),
];

async function chat(scroller: unknown, blocks = BLOCKS) {
  return mount(
    createElement(TranscriptBlocks, {
      blocks,
      streamingKey: null,
      request: async () => ({}),
      chatId: 'x',
      imageOwner: 'x',
      scroller,
    }),
  );
}
const quote = (host: Element, words: string) =>
  host.querySelector(`button[aria-label="Show quoted message: ${words}"]`) as HTMLButtonElement | null;

test('a tap on a quote scrolls to the message above it; one that is not there, or a list that cannot be measured, is said', async (t) => {
  flag(t, true);
  const scrolled: object[] = [];
  const measured: string[] = [];
  let fail = false;
  const scroller = { current: { getInnerViewRef: () => ({}), scrollTo: (to: object) => scrolled.push(to) } };
  const v = await chat(scroller);
  // each view says which words it holds when it is measured; nothing draws again between here and the taps
  for (const el of v.host.querySelectorAll('div'))
    (el as any).measureLayout = (_to: unknown, done: (x: number, y: number) => void, failed: () => void) => {
      measured.push(el.textContent!);
      return fail ? failed() : done(0, 200);
    };
  g.__alerts = [];
  await act(async () => quote(v.host, 'the build failed')!.click());
  assert.deepEqual(scrolled, [{ y: 184, animated: true }]);
  assert.match(measured[0], /^the build failed$/, 'the reply above, not the one below that repeats the words');
  await act(async () => quote(v.host, 'never said')!.click());
  assert.equal(g.__alerts.at(-1).message, QUOTE_NOT_SHOWN);
  fail = true;
  await act(async () => quote(v.host, 'the build failed')!.click());
  assert.equal(g.__alerts.length, 2);
  scroller.current = null as never;
  await act(async () => quote(v.host, 'the build failed')!.click());
  assert.equal(g.__alerts.length, 3);
  await v.done();
});

test('the first of multiple quote-only buttons hosts the message actions without stealing them from later buttons', async (t) => {
  flag(t, true);
  const v = await chat(undefined, [row('only', 'user', '> first distinct quote\n\n> second distinct quote')]);
  const first = quote(v.host, 'first distinct quote') as any;
  const second = quote(v.host, 'second distinct quote') as any;
  assert.ok(first.__press.accessibilityActions.some(({ name }: { name: string }) => name === 'copy'));
  assert.equal(second.__press.accessibilityActions, undefined);
  await v.done();
});

test('the usage-limit notice never becomes the original of a quote', async (t) => {
  flag(t, true);
  const target = row('quota', 'assistant', 'the build failed');
  const limit = { ...target, row: { ...target.row, usageLimit: true } };
  const scroller = { current: { getInnerViewRef: () => ({}), scrollTo: () => assert.fail('the notice is not a message') } };
  const v = await chat(scroller, [limit, row('mine', 'user', '> the build failed\n\nwhy?')]);
  for (const el of v.host.querySelectorAll('div'))
    (el as any).measureLayout = (_to: unknown, done: (x: number, y: number) => void) => done(0, 200);
  g.__alerts = [];
  assert.match(v.host.textContent!, /Usage limit reached/i);
  await act(async () => quote(v.host, 'the build failed')!.click());
  assert.equal(g.__alerts.at(-1).message, QUOTE_NOT_SHOWN);
  await v.done();
});

test('off, a quote is only a quote', async (t) => {
  flag(t, false);
  const v = await chat(undefined);
  assert.equal(quote(v.host, 'the build failed'), null);
  assert.match(v.host.textContent!, /the build failed/);
  await v.done();
});

test('quote navigation does not wrap animated rows or steal the quoted message accessibility actions', async (t) => {
  flag(t, true);
  const seen: object[] = [];
  const stop = watchSentTop((y: number, refine: boolean) => seen.push({ y, refine }));
  t.after(stop);
  const v = await chat(undefined);
  const rowGroup = v.host.querySelector('[data-skip-entering="true"]')!;
  assert.equal(rowGroup.querySelectorAll(':scope > [data-layout]').length, rowGroup.children.length);
  g.__phoneOnLayout({ nativeEvent: { layout: { y: 421 } } });
  assert.deepEqual(seen, [{ y: 421, refine: true }]);
  assert.ok(quote(v.host, 'the build failed'));
  const body = [...v.host.querySelectorAll('span')].find((el) => el.textContent === 'why?' && (el as any).__onAccessibilityAction);
  assert.ok(body, 'message actions remain on the accessible text next to the quote button');
  await v.done();
});

test('late native measurements cannot jump after a second quote tap or replace the new scroll view', async (t) => {
  flag(t, true);
  const scrolled: object[] = [];
  const pending: Array<(x: number, y: number) => void> = [];
  const list = () => ({ getInnerViewRef: () => ({}), scrollTo: (to: object) => scrolled.push(to) });
  const scroller = { current: list() };
  const v = await chat(scroller);
  for (const el of v.host.querySelectorAll('div'))
    (el as any).measureLayout = (_to: unknown, done: (x: number, y: number) => void) => pending.push(done);
  for (let i = 0; i < 2; i++) await act(async () => quote(v.host, 'the build failed')!.click());
  pending[0](0, 200);
  assert.deepEqual(scrolled, []);
  pending[1](0, 90);
  assert.deepEqual(scrolled, [{ y: 74, animated: true }]);
  await act(async () => quote(v.host, 'the build failed')!.click());
  scroller.current = list();
  pending[2](0, 200);
  assert.equal(scrolled.length, 1);
  await v.done();
});
