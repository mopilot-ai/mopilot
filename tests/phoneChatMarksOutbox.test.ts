// A text-only send on a computer with message identity: the id the pin asks for is the id the outbox bubble, the pending copy and the record carry, with or without pictures.
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { act, click, createElement, createRoot, flush } from './support/phone/component-kit';
import { fakeDraft } from './support/phone/drafts';
import { scripted } from './support/phone/m3';
import { withOutbox } from './support/phone/outbox-kit';
import { emit, fakeExpo, resetSeen, seen } from './support/phone/chatSurfaceFake';

mock.module(new URL('./support/phone/expo-core.ts', import.meta.url).href, { namedExports: fakeExpo() });
const ThreadPath = '../mobile/src/screens/Thread';
const keyboardOwnerPath = '../mobile/src/chat/keyboardOwner';
const { Thread } = await import(ThreadPath);
const { setFrontChat } = await import(keyboardOwnerPath);
const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
  setFrontChat(null);
  resetSeen();
});

test('identity computer, text only: the pin id has a mark while the outbox bubble is the only bubble', async () => {
  const rig = scripted((m) =>
    m === 'chat.follow'
      ? {
          rev: 1,
          feedSeq: 0,
          session: { turn: 'idle', cards: [] },
          itemsShape: 'rows',
          items: [
            { role: 'user', text: 'old' },
            { role: 'assistant', text: 'reply' },
          ],
        }
      : m === 'machine.hello'
        ? { capabilities: { messageIdentity: 1 } }
        : m === 'chat.send'
          ? new Promise(() => {})
          : undefined,
  );
  await rig.runtime.request('machine.hello', {});
  withOutbox(rig.runtime, { online: () => false });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  let draft = '';
  let queued: any[] = [];
  const render = () =>
    act(async () =>
      root.render(
        createElement(Thread, {
          runtime: rig.runtime,
          chatId: 'c',
          back: () => {},
          queued,
          drafts: fakeDraft(draft, { set: (v: string) => (draft = v), clear: () => (draft = '') }),
        }),
      ),
    );
  await render();
  await flush();
  draft = 'hello there';
  await render();
  await click('Send message');
  await flush();
  const sentId = seen.calls.find((c) => c.startsWith('pin '))!.slice(4);
  queued = [
    {
      pairId: 'p',
      chatId: 'c',
      text: 'hello there',
      attachments: [],
      nativeId: rig.runtime.messageIdentity('chat.send', 'c', sentId),
      id: sentId,
      at: 1,
      status: 'queued',
      error: null,
    },
  ];
  seen.marks.length = 0;
  await render();
  await flush();
  await new Promise((r) => setTimeout(r, 1200));
  await render();
  const pin = seen.calls.find((c) => c.startsWith('pin '));
  assert.ok(pin);
  assert.ok(seen.marks.includes(pin!.slice(4)), `pin ${pin} but marks ${seen.marks}`);
});

test('a waiting message that is opened to be changed goes to the top of the page, where the keyboard and the header leave it in sight', async () => {
  const rig = scripted((m) =>
    m === 'chat.follow'
      ? { rev: 1, feedSeq: 0, session: { turn: 'idle', cards: [] }, itemsShape: 'rows', items: [{ role: 'assistant', text: 'reply' }] }
      : undefined,
  );
  withOutbox(rig.runtime, { online: () => false });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const waits = (id: string, text: string) => ({
    pairId: 'p',
    chatId: 'c',
    text,
    attachments: [],
    id,
    at: 1,
    status: 'queued',
    error: null,
  });
  await act(async () =>
    root.render(
      createElement(Thread, {
        runtime: rig.runtime,
        chatId: 'c',
        back: () => {},
        queued: [waits('one-one-one', 'first'), waits('two-two-two', 'second')],
        drafts: fakeDraft(''),
      }),
    ),
  );
  await flush();
  const marks = [...new Set(seen.marks)].filter((mark) => /one-one-one|two-two-two/.test(mark));
  assert.equal(marks.length, 2);
  assert.ok(!seen.calls.some((c) => c.startsWith('pin ')));
  await click('Edit this message');
  let pinned = 0;
  const pins = () => seen.calls.filter((c) => c.startsWith('pin '));
  assert.deepEqual(pins(), [`pin ${marks[0]}`]);
  // its keyboard comes, while React Native still counts the message where it stood before (on the iPhone: at 664, in truth at 105): that place is the pin's alone
  const g = globalThis as any;
  g.__phoneInner = 'content';
  g.__scrolledTo = [];
  const field = host.querySelector('input[aria-label="Edit this message"]') as any;
  field.measureLayout = (_content: unknown, done: (...box: number[]) => void) => done(0, 1758, 257, 48);
  field.measureInWindow = (done: (...box: number[]) => void) => done(0, 664, 257, 48);
  field.focus();
  const keyboard = async () => {
    await act(async () => g.__keyboardListeners.keyboardWillShow({ endCoordinates: { screenY: 434 } }));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 60)));
  };
  await keyboard();
  assert.deepEqual(g.__scrolledTo, []);
  assert.deepEqual(
    pins(),
    [`pin ${marks[0]}`, `pin ${marks[0]}`],
    'the keyboard may have lifted the list for a card under the message: the message goes back to the top',
  );
  pinned = pins().length;
  // the computer is back and its rows join above: the message is brought back into sight, unless the reader has gone elsewhere since
  const gap = '{"gap":8}';
  const list = host.querySelector('input[aria-label="Edit this message"]')!.closest(`[data-style='${gap}']`) as any;
  const pushed = (y: number) => act(async () => list.__onLayout({ nativeEvent: { layout: { y, height: 200 } } }));
  await pushed(600);
  assert.equal(pins().length, pinned + 1);
  await act(async () => emit.state(false, true, 'free'));
  await pushed(1400);
  await keyboard();
  assert.equal(pins().length, pinned + 1);
  assert.equal(
    g.__scrolledTo.length,
    1,
    'the reader took it from there and types again: it comes up from under the keyboard as any field does',
  );
  delete g.__phoneInner;
  delete g.__scrolledTo;
});
