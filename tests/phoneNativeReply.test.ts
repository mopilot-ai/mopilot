// A reply drawn by the native markdown view (the development switch): the view gets the whole text, our style, the menu of a selection, and links that do what they do in every other reply.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot } from './support/phone/component-kit';
import { typo } from '../mobile/src/typography.ts';

// loaded after the phone's stand-ins: it asks React for a hook
const switchPath = '../mobile/src/presentation/nativeReply';
const bubblePath = '../mobile/src/components/MessageBubble';
const linksPath = '../mobile/src/chatLinks';
const replyPath = '../mobile/src/replyContext';
const sidePath = '../mobile/src/sideChat';
const { setNativeReply } = await import(switchPath);
const { MessageBubble } = await import(bubblePath);
const { ChatLinkContext } = await import(linksPath);
const { ReplyContext } = await import(replyPath);
const { SideChatContext } = await import(sidePath);
const g = globalThis as any;

type Around = { openChat?: (id: string) => void; ask?: (words: string) => void; side?: unknown };
async function draw(props: Record<string, unknown>, { openChat, ask = undefined, side = null }: Around = {}) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const inside = createElement(MessageBubble, { role: 'assistant', ...props });
  const node = createElement(
    ChatLinkContext.Provider,
    { value: openChat },
    createElement(ReplyContext.Provider, { value: ask ?? null }, createElement(SideChatContext.Provider, { value: side }, inside)),
  );
  await act(async () => root.render(node));
  return {
    host,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

afterEach(() => {
  setNativeReply(false);
  g.__nativeReply = undefined;
  g.__openedUrls = undefined;
  g.__actionSheet = undefined;
  g.__phonePlatform = undefined;
  g.__phoneFontScale = undefined;
});

test('off, a reply is React text; on, open replies become one native view each, and back', async () => {
  const v = await draw({ text: 'Hello **you**' });
  assert.equal(v.host.querySelector('[data-native-reply]'), null);
  await act(async () => setNativeReply(true));
  assert.equal(v.host.querySelector('[data-native-reply]')!.textContent, 'Hello **you**', 'the view takes the source itself');
  await act(async () => setNativeReply(false));
  assert.equal(v.host.querySelector('[data-native-reply]'), null);
  await v.done();
});

test('the view has the reply’s type and faces it can find by name, and its list’s gap grows with the text size', async () => {
  setNativeReply(true);
  const v = await draw({ text: 'x' });
  const { markdownStyle, streaming, selectable } = g.__nativeReply;
  assert.equal(markdownStyle.paragraph.fontSize, typo.reply.fontSize);
  assert.equal(markdownStyle.code.fontFamily, 'Menlo');
  assert.equal(selectable, true);
  assert.equal(streaming, false);
  await v.done();
  g.__phoneFontScale = 2;
  const large = await draw({ text: 'x', streaming: true });
  assert.equal(g.__nativeReply.markdownStyle.list.gapWidth, 2 * markdownStyle.list.gapWidth);
  assert.equal(g.__nativeReply.streaming, true);
  await large.done();
});

test('a selection’s menu asks about the words, starts a side chat with them, and copies the message; what cannot be done is not there', async () => {
  setNativeReply(true);
  const got: string[] = [];
  const v = await draw(
    { text: 'All of it' },
    { ask: (words) => got.push(`ask ${words}`), side: { start: (words: string) => got.push(`side ${words}`) } },
  );
  const items = g.__nativeReply.contextMenuItems as { text: string; onPress: (e: { text: string }) => void }[];
  assert.deepEqual(
    items.map((item) => item.text),
    ['Ask', 'Start a side chat', 'Copy message'],
  );
  for (const item of items) await act(async () => item.onPress({ text: 'some words' }));
  assert.deepEqual(got, ['ask some words', 'side some words']);
  assert.equal(g.__clipboard, 'All of it');
  await v.done();
  const bare = await draw({ text: 'x' }, { side: { why: 'no fork' } });
  assert.deepEqual(
    g.__nativeReply.contextMenuItems.map((item: { text: string }) => item.text),
    ['Copy message'],
  );
  await bare.done();
});

test('a link opens as in any reply: a chat in the app, a web address by iOS, another scheme not at all; a long press asks first', async () => {
  setNativeReply(true);
  const chats: string[] = [];
  const v = await draw({ text: 'x' }, { openChat: (id) => chats.push(id) });
  const { onLinkPress, onLinkLongPress } = g.__nativeReply;
  onLinkPress({ url: 'mopilot:chat/c1' });
  onLinkPress({ url: 'https://example.com' });
  onLinkPress({ url: 'tel:123' });
  assert.deepEqual(chats, ['c1']);
  assert.deepEqual(g.__openedUrls, ['https://example.com']);
  onLinkLongPress({ url: 'https://example.com/2' });
  assert.deepEqual(g.__actionSheet.options, ['Open in browser', 'Copy link', 'Cancel']);
  g.__actionSheet.pick(0);
  assert.equal(g.__openedUrls[1], 'https://example.com/2');
  await v.done();
  g.__phonePlatform = 'android';
  const other = await draw({ text: 'x' });
  assert.equal(g.__nativeReply.onLinkLongPress, undefined, 'the sheet is iOS’s');
  await other.done();
});
