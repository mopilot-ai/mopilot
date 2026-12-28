// The menu of something held on an iPhone: the system's own, beside the message, the code or the table that is held, or at the finger, with the action sheet where a build or an iOS has none.
import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';

const at = (name: string) => import(`../mobile/src/${name}`);
const { Dimensions } = await import('react-native' as string);
const { MessageBubble } = await at('components/MessageBubble');
const { showLinkMenu } = await at('components/linkMenu');
const { ScreenFrame } = await at('components/ui');
const { setHeldMenu, openHeldMenu } = await at('platform/heldMenu');
const { noteTouch } = await at('lastTouch');
const g = globalThis as any;

type Opened = { view: Element | null; finger: number[]; floor: number; title: string; items: { title: string; icon: string }[] };
/** The native part: it notes what it was asked to open and answers `choice`. */
function native(choice: number | Error) {
  const opened: Opened[] = [];
  setHeldMenu(async (view: Element | null, finger: number[], floor: number, title: string, items: Opened['items']) => {
    opened.push({ view, finger, floor, title, items });
    if (choice instanceof Error) throw choice;
    return choice;
  });
  return opened;
}
afterEach(() => {
  setHeldMenu(null);
  delete g.__phoneKeyboardHeight;
  delete g.__actionSheet;
  delete g.__clipboard;
  document.body.replaceChildren();
});

async function mount(node: any) {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  await act(async () => root.render(node));
  return { host, done: () => act(async () => root.unmount()) };
}
const holdable = (host: Element) => [...host.querySelectorAll('button')].filter((b: any) => b.__press?.onLongPress) as any[];
/** A long press as React Native calls it: by then its event has let go of its target. */
async function hold(what: any) {
  await act(async () => what.__press.onLongPress({ currentTarget: null }));
  await flush();
}
const YOURS = { role: 'user', text: 'Round **once**, at the end' };
const LINK = { open: 'Open', copy: 'Copy link', cancel: 'Cancel' };

test('a link opens it where the finger went down; before any touch there is the action sheet', async () => {
  const opened = native(-1);
  showLinkMenu('https://a.io', LINK, () => undefined);
  assert.equal(opened.length, 0, 'nobody has touched the app yet');
  assert.deepEqual(g.__actionSheet.options, ['Open', 'Copy link', 'Cancel']);
  const v = await mount(createElement(ScreenFrame, null, createElement(MessageBubble, YOURS)));
  const touch = Object.assign(new Event('touchstart', { bubbles: true }), { pageX: 201, pageY: 401 });
  await act(async () => void v.host.querySelector('button')!.dispatchEvent(touch));
  noteTouch({ nativeEvent: {} });
  showLinkMenu('https://a.io', LINK, () => undefined);
  await flush();
  assert.deepEqual(opened, [
    {
      view: null,
      finger: [201, 401],
      floor: 0,
      title: 'https://a.io',
      items: [
        { title: 'Open', icon: 'safari' },
        { title: 'Copy link', icon: 'link' },
      ],
    },
  ]);
  const long = `https://a.io/${'very/'.repeat(80)}`;
  showLinkMenu(long, LINK, () => undefined);
  await flush();
  assert.equal(opened[1]!.title, `${long.slice(0, 79)}…`, 'a long address is not shown whole: the menu would fill the screen');
  await v.done();
});

test('a held message opens the system menu beside its bubble, and the choice is done', async () => {
  noteTouch({ nativeEvent: { pageX: 30, pageY: 50 } });
  const opened = native(0);
  const v = await mount(createElement(MessageBubble, YOURS));
  const [bubble] = holdable(v.host);
  await hold(bubble);
  assert.equal(opened[0].view, bubble.parentElement, 'the coloured box, not the words in it');
  assert.deepEqual(
    { ...opened[0], view: null },
    {
      view: null,
      finger: [30, 50],
      floor: 0,
      title: '',
      items: [
        { title: 'Copy', icon: 'doc.on.doc' },
        { title: 'Select Text', icon: 'character.cursor.ibeam' },
      ],
    },
  );
  assert.equal(g.__clipboard, YOURS.text);
  assert.equal(g.__actionSheet, undefined, 'no sheet in the middle of the screen');
  await v.done();
});

test('held code and a held table open it beside their own block, and the words of a reply at the finger', async () => {
  noteTouch({ nativeEvent: { pageX: 30, pageY: 50 } });
  const opened = native(0);
  const text = 'Look:\n\n```ts\nround(total)\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |';
  const v = await mount(createElement(MessageBubble, { role: 'assistant', text }));
  const [reply, code, table] = holdable(v.host);
  await hold(code);
  assert.equal(g.__clipboard, 'round(total)');
  assert.deepEqual(
    [opened[0].items[0].title, opened[0].view!.textContent],
    ['Copy code', 'round(total)⧉'],
    'the block with its Copy button',
  );
  assert.ok(opened[0].view!.contains(code));
  await hold(table);
  assert.deepEqual(
    [opened[1].items[0].title, opened[1].view!.contains(table), opened[1].view!.contains(code)],
    ['Copy table', true, false],
  );
  await hold(reply);
  assert.deepEqual([opened[2].items[0].title, opened[2].view], ['Copy', null]);
  await v.done();
});

test('with the keyboard up the native part knows where it begins', async () => {
  noteTouch({ nativeEvent: { pageX: 30, pageY: 50 } });
  const opened = native(-1);
  g.__phoneKeyboardHeight = 300;
  const v = await mount(createElement(MessageBubble, YOURS));
  await hold(holdable(v.host)[0]);
  assert.equal(opened[0].floor, Dimensions.get().height - 300);
  assert.equal(g.__clipboard, undefined, 'a menu left without a choice does nothing');
  assert.equal(g.__actionSheet, undefined);
  await v.done();
});

test('an iOS that cannot open it, one that fails and a build without the module show the action sheet', async () => {
  noteTouch({ nativeEvent: { pageX: 30, pageY: 50 } });
  for (const choice of [-2, new Error('no window'), null]) {
    if (choice === null) setHeldMenu(null);
    else native(choice);
    delete g.__actionSheet;
    const v = await mount(createElement(MessageBubble, YOURS));
    await hold(holdable(v.host)[0]);
    assert.deepEqual(g.__actionSheet.options, ['Copy', 'Select Text', 'Cancel'], String(choice));
    await v.done();
  }
});

test('the native part puts itself in place at launch and is told the view by its tag; a build without it leaves none', async () => {
  await import('../mobile/src/platform/heldMenuNative.ts?none' as string);
  assert.equal(openHeldMenu(null, [1, 2], '', []), null, 'no such module');
  const asked: unknown[] = [];
  const core = mock.module(new URL('./support/phone/expo-core.ts', import.meta.url).href, {
    namedExports: {
      requireNativeModule: () => ({ openMenu: async (...with_: unknown[]) => (asked.push(with_), 1) }),
      requireNativeView: () => null,
    },
  });
  await import('../mobile/src/platform/heldMenuNative.ts?some' as string);
  assert.equal(await openHeldMenu({ __tag: 77 }, [1, 2], 'Title', [{ title: 'Copy', icon: 'doc.on.doc' }]), 1);
  await openHeldMenu({}, [1, 2], '', []);
  await openHeldMenu(null, [1, 2], '', []);
  assert.deepEqual(asked, [
    [77, [1, 2], 0, 'Title', [{ title: 'Copy', icon: 'doc.on.doc' }]],
    [0, [1, 2], 0, '', []],
    [0, [1, 2], 0, '', []],
  ]);
  core.restore();
});
