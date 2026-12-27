// The real chat page on the native surface path (stand-in views): its tree, the pin after a send with the same mark on every bubble, the keyboard owner, the jump disc, and the older path still there as a switch.
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { act, click, createElement, createRoot, flush } from './support/phone/component-kit';
import { fakeDraft } from './support/phone/drafts';
import { scripted } from './support/phone/m3';
import { fakeExpo, emit, lastSurface, resetSeen, seen } from './support/phone/chatSurfaceFake';
import { waitFor } from './support/waitFor';

mock.module(new URL('./support/phone/expo-core.ts', import.meta.url).href, { namedExports: fakeExpo() });
const threadPath = '../mobile/src/screens/Thread';
const pathPath = '../mobile/src/chat/scrollPath';
const ownerPath = '../mobile/src/chat/keyboardOwner';
const { Thread } = await import(threadPath);
const { setOlderChatScroll, SURFACE_AVAILABLE } = await import(pathPath);
const { setFrontChat, useChatOwnsKeyboard } = await import(ownerPath);

const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
  setOlderChatScroll(false);
  setFrontChat(null);
  resetSeen();
});

async function open(chatId = 'c', extra: Record<string, unknown> = {}, cards: unknown[] = []) {
  const rig = scripted((m) =>
    m === 'chat.follow'
      ? {
          rev: 1,
          feedSeq: 0,
          session: { turn: 'idle', cards },
          itemsShape: 'rows',
          items: Array.from({ length: 6 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `message ${i}` })),
        }
      : undefined,
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  let draft = '';
  const render = () =>
    act(async () =>
      root.render(
        createElement(Thread, {
          runtime: rig.runtime,
          chatId,
          back: () => {},
          ...extra,
          drafts: fakeDraft(draft, { set: (v: string) => (draft = v), clear: () => (draft = '') }),
        }),
      ),
    );
  await render();
  await flush();
  return {
    host,
    rig,
    send: async (text: string) => {
      draft = text;
      await render();
      await click('Send message');
      await flush();
    },
  };
}

test('the stand-in views are what the build has', () => {
  assert.equal(SURFACE_AVAILABLE, true);
});

test('the page is a surface holding the list, with the composer in the dock and the header’s height above the first message', async () => {
  const page = await open();
  const surface = page.host.querySelector('[data-surface="c"]')!;
  assert.ok(surface, 'the surface');
  assert.ok(surface.querySelector('[data-scrollview]'), 'the list is in it');
  const dock = surface.querySelector('[data-dock]')!;
  assert.ok(dock.querySelector('[aria-label="Send message"], button'), 'the composer rides the dock');
  assert.equal(lastSurface().topInset, 60, 'the list runs under the header, its first message starts below it');
  assert.equal(lastSurface().chat, 'c');
  assert.equal(dock.getAttribute('data-dock'), 'focus');
});

test('a send pins the message by one id, and the outbox bubble carries the same mark', async () => {
  const page = await open();
  await page.send('hello there');
  const pin = seen.calls.find((call) => call.startsWith('pin '));
  assert.ok(pin, `pinned: ${seen.calls.join(',')}`);
  const id = pin!.slice(4);
  assert.ok(seen.marks.includes(id), `a bubble carries ${id}: ${seen.marks.join(',')}`);
});

test('the switch gives a chat opened after it the older path: no surface, no dock', async () => {
  setOlderChatScroll(true);
  const page = await open();
  assert.equal(page.host.querySelector('[data-surface]'), null);
  assert.equal(page.host.querySelector('[data-dock]'), null);
  assert.equal(seen.marks.length, 0);
});

test('the surface says the reader is away: the jump disc shows and a tap goes to the end', async () => {
  const page = await open();
  assert.equal(page.host.querySelector('button[aria-label="Jump to the latest message"]'), null);
  await act(async () => emit.state(false, true));
  const disc = page.host.querySelector('button[aria-label="Jump to the latest message"]')!;
  assert.ok(disc, 'the disc');
  assert.ok(disc.closest('[data-dock]'), 'it rides the dock');
  await act(async () => void (disc as HTMLElement).click());
  assert.ok(seen.calls.includes('toEnd'));
});

test('the chat in front owns the keyboard while it is on the surface, and gives it back when another screen is in front', async () => {
  let owns = false;
  const Probe = () => ((owns = useChatOwnsKeyboard()), null);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(createElement(Probe)));
  await open('c');
  assert.equal(owns, false, 'not in front yet');
  await act(async () => setFrontChat('c'));
  assert.equal(owns, true);
  await act(async () => setFrontChat(null));
  assert.equal(owns, false, 'the Changes page in front: the frame pads again');
  await act(async () => setFrontChat('other'));
  assert.equal(owns, false, 'a chat that is on the older path or not open owns nothing');
});

test('a question in the chat takes your own words: the tap keeps the keyboard, and the list brings the field up from under it', async () => {
  const g = globalThis as any;
  const question = {
    id: 'where',
    question: 'Where should it round?',
    isOther: true,
    options: [{ label: 'Per item' }, { label: 'At the end' }],
  };
  const page = await open('c', {}, [
    { id: 'q', title: 'Questions', questions: [question], choices: [{ key: 'answer', label: 'Send answers' }] },
  ]);
  const field = page.host.querySelector('input[placeholder="Something else"]') as any;
  const list = field.closest('[data-scrollview]') as any;
  assert.ok(list, 'the card is one of the messages');
  const before = g.__keyboardDismissed ?? 0;
  field.focus();
  await act(async () => list.__touchEnd({ target: field, nativeEvent: { changedTouches: [{}] } }));
  assert.equal(g.__keyboardDismissed ?? 0, before, 'the field keeps the keyboard it was just given');
  g.__phoneInner = 'content';
  const moves: { y: number }[] = (g.__scrolledTo = []);
  field.measureLayout = (_content: unknown, done: (...box: number[]) => void) => done(0, 1400, 300, 47);
  field.measureInWindow = (done: (...box: number[]) => void) => done(0, 700, 300, 47);
  await act(async () => g.__keyboardListeners.keyboardWillShow({ endCoordinates: { screenY: 590 } }));
  await waitFor(() => moves.length > 0, 'the list moves', { step: () => act(async () => new Promise((r) => setTimeout(r, 10))) });
  assert.ok(moves[0].y > 700, 'further down the chat, so the field stands higher');
  delete g.__phoneInner;
});

test('the finger and glide being over releases older rows', async () => {
  const page = await open();
  await act(async () => emit.settled());
  assert.ok(page.host.querySelector('[data-surface]'));
});

test('the computer record of the message that opened the chat carries the mark of that send, the same id the pending copy would', async () => {
  const page = await open('c', { first: { text: 'message 4', id: 'f1' } });
  assert.ok(page.host.querySelector('[data-mark="f1"]'), `marks: ${seen.marks.join(',')}`);
  assert.equal(page.host.querySelectorAll('[data-mark]').length, 1, 'one row carries it');
});

test('a message with a computer id is marked by that id, and an older record has no mark', async () => {
  const page = await open('c', { first: { text: 'message 4', id: 'f1', nativeId: 'n-7' } });
  assert.ok(page.host.querySelector('[data-mark="n-7"]'));
  assert.equal(page.host.querySelector('[data-mark="f1"]'), null);
});
