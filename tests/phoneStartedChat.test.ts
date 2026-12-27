// A chat started on this phone: its first message stands at the top as any message sent, nothing is offered above it, and it is drawn once, also when the chat is opened again after it has grown.
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { act, click, createElement, createRoot, flush, inputText } from './support/phone/component-kit';
import { fakeDraft } from './support/phone/drafts';
import { fakeMedia, scripted } from './support/phone/m3';
import { emit, fakeExpo, resetSeen, seen } from './support/phone/chatSurfaceFake';

mock.module(new URL('./support/phone/expo-core.ts', import.meta.url).href, { namedExports: fakeExpo() });
const threadPath = '../mobile/src/screens/Thread';
const pathPath = '../mobile/src/chat/scrollPath';
const startedPath = '../mobile/src/chat/useStartedChat';
const { Thread } = await import(threadPath);
const { setOlderChatScroll } = await import(pathPath);
const { beginsHere, unrecorded } = await import(startedPath);
const sheetPath = './support/phone/newChatSheet';
const { mount } = await import(sheetPath);

const you = (id: string, text: string) => ({ id, role: 'user', text });
const agent = (id: string, text: string) => ({ id, role: 'assistant', text });
/** The rows of a long first turn, without the message it answers. */
const later = Array.from({ length: 30 }, (_, i) => agent(`a${i}`, `Part ${i}`));

const leave: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const each of leave.splice(0)) await each();
  setOlderChatScroll(false);
  resetSeen();
});

const pins = () => seen.calls.filter((call) => call.startsWith('pin '));

/** Opens the chat's page: `first` as New chat hands it over, `items` as the computer answers. */
async function open(first: object | undefined, items: object[]) {
  const rig = scripted((m) =>
    m === 'chat.follow' ? { rev: 1, feedSeq: 0, session: { turn: 'running', cards: [] }, itemsShape: 'rows', items } : undefined,
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(createElement(Thread, { runtime: rig.runtime, chatId: 'c', first, back: () => {}, drafts: fakeDraft('') })),
  );
  await flush();
  await flush();
  let gone = false;
  const close = async () => {
    if (gone) return;
    gone = true;
    await act(async () => root.unmount());
    host.remove();
  };
  leave.push(close);
  return {
    close,
    times: (words: string) => host.textContent!.split(words).length - 1,
    offers: () => /Load earlier messages/.test(host.textContent!),
    pins,
  };
}

test('the message a chat is started with stands at the top while its answer grows, as one sent later does', async () => {
  const first = { id: 'f1', text: 'grow the answer' };
  const page = await open(first, [you('u', 'grow the answer'), agent('a', 'Part 1')]);
  assert.deepEqual(page.pins(), ['pin f1']);
  await page.close();
  const again = await open(first, [you('u', 'grow the answer'), agent('a', 'Part 1')]);
  assert.deepEqual(again.pins(), ['pin f1'], 'opened again it opens at its end');
});

test('New chat hands its message on with the id it was started with, words alone too, and the chat puts it at the top', async () => {
  let asked: any;
  await mount(
    (m: string, p: any) => {
      if (m === 'chat.start') return (asked = p), { chatId: 'claude:new' };
      if (m === 'chat.follow') return { rev: 1, feedSeq: 0, session: { turn: 'running', cards: [] }, itemsShape: 'rows', items: [] };
      return undefined;
    },
    { media: fakeMedia().media },
  );
  await click('Start a new chat');
  await inputText('Describe a task', 'grow the answer');
  await click('Start chat');
  await flush();
  assert.equal(asked.text, 'grow the answer');
  assert.deepEqual(pins(), [`pin ${asked.startId}`]);
  assert.ok(seen.marks.includes(asked.startId), 'the bubble carries that mark');
});

test('one with a computer id is put there under that id, which its record carries too', async () => {
  const page = await open({ id: 'f1', nativeId: 'n-1', text: 'grow' }, []);
  assert.deepEqual(page.pins(), ['pin n-1']);
});

test('the list is asked only after its first layout: that one starts the chat anew and forgets what it was told before', async () => {
  seen.laidOut = false;
  const page = await open({ id: 'f2', text: 'grow' }, []);
  assert.deepEqual(page.pins(), []);
  await act(async () => emit.state(true, false));
  assert.deepEqual(page.pins(), ['pin f2']);
  await act(async () => emit.state(false, false, 'pinned'));
  assert.deepEqual(page.pins(), ['pin f2'], 'once');
});

test('no earlier messages are offered above the message a chat began with', async () => {
  const rows = [you('u', 'fix the build'), agent('a', 'On it')];
  assert.equal((await open({ id: 'f1', text: 'fix the build' }, rows)).offers(), false);
  assert.equal((await open(undefined, rows)).offers(), true, 'a chat started elsewhere: the phone has to ask first');
});

test('nor before the computer has the message on record', async () => {
  const page = await open({ id: 'f1', text: 'fix the build' }, [agent('a', 'On it')]);
  assert.deepEqual([page.offers(), page.times('fix the build')], [false, 1]);
});

test('a chat opened again after it has grown shows its newest rows alone, with the way to the earlier ones', async () => {
  const first = { id: 'f1', text: 'fix the build' };
  await (await open(first, [you('u', 'fix the build'), agent('a0', 'Part 0')])).close();
  const page = await open(first, later);
  assert.equal(page.times('fix the build'), 0, 'its place is further up');
  assert.equal(page.offers(), true);
});

test('the older scroll of a phone without the native list knows a message’s place only from the tap on, and is not asked', async () => {
  setOlderChatScroll(true);
  const page = await open({ id: 'f1', text: 'grow' }, [you('u', 'grow'), agent('a', 'Part 1')]);
  assert.deepEqual([page.pins(), page.offers()], [[], false]);
});

test('a chat begins with the rows it shows while they start with its first message; older rows that join never say so, and never take it back', () => {
  const first = { id: 'f', text: 'go' };
  const row = (text: string, key: string) => ({ role: 'user', text, key });
  const full = Array.from({ length: 30 }, (_, i) => ({ role: 'assistant', text: `${i}`, key: `a${i}` }));
  assert.equal(beginsHere(undefined, [], false, false), false);
  assert.equal(beginsHere(first, [], false, false), true, 'on its way');
  assert.equal(beginsHere(first, full, false, true), false, 'a full answer without it: it is further up');
  assert.equal(beginsHere(first, full.slice(1), true, true), false, 'or rows above the first answer');
  assert.equal(unrecorded(first), first);
  assert.equal(beginsHere(first, [row('go', 'u'), ...full], false, false), true);
  assert.equal(unrecorded(first), undefined, 'its record was seen');
  assert.equal(beginsHere(first, [row('go', 'u'), ...full], true, true), true, 'read again: rows kept above the new answer');
  assert.equal(beginsHere(first, [row('go', 'u'), ...full], true, false), false, 'paged back to it: the row above stays');
  assert.equal(beginsHere(first, full, false, true), false);
  assert.equal(unrecorded(undefined), undefined);
});
