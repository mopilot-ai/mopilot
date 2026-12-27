// A message sent while a reply still runs stays in sight: the chat goes to its end and follows it, and the message goes to the top once the computer has sent it; a reader who went elsewhere meanwhile is left alone.
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { act, click, createElement, createRoot, flush } from './support/phone/component-kit';
import { fakeDraft } from './support/phone/drafts';
import { scripted } from './support/phone/m3';
import { fakeExpo, lastSurface, resetSeen, seen } from './support/phone/chatSurfaceFake';
import { waitFor } from './support/waitFor';

mock.module(new URL('./support/phone/expo-core.ts', import.meta.url).href, { namedExports: fakeExpo() });
const threadPath = '../mobile/src/screens/Thread';
const pinPath = '../mobile/src/chat/useSentPin';
const { Thread } = await import(threadPath);
const { useSentPin } = await import(pinPath);

const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
  resetSeen();
});
function mount() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  return { host, render: (node: unknown) => act(async () => root.render(node as any)) };
}

/** The hook on a page that only writes down what it is asked; `byRow`: its scroll can find a message among the rows. */
async function rig(byRow = true) {
  const calls: string[] = [];
  const at = { left: false, pinned: true };
  const page = {
    ...(byRow ? { pinRow: (mark: string) => void calls.push(`pin row ${mark}`) } : {}),
    pin: (mark: string, text?: string) => void calls.push(`pin ${mark} "${text}"`),
    jump: () => void calls.push('end'),
    left: () => at.left,
    holdsPin: () => at.pinned,
  };
  const state = { running: false, sent: [] as any[], rows: [] as any[], held: [] as any[] };
  let place!: (id: string, mark: string, text?: string) => void;
  const Page = () => ((place = useSentPin(page, state.running, state.sent, state.rows, state.held)), null);
  const { render } = mount();
  const draw = (next: Partial<typeof state> = {}) => (Object.assign(state, next), render(createElement(Page)));
  await draw();
  const send = (id: string, more: object = {}) => {
    state.sent = [...state.sent, { id, text: id, base: 0, ...more }];
    place(id, `mark-${id}`, id);
  };
  return { calls, at, draw, send };
}
const record = (text: string) => ({ key: `row-${text}`, role: 'user', text });

test('with no turn running a sent message goes to the top at once, and its record asks for nothing more', async () => {
  const r = await rig();
  r.send('a');
  assert.deepEqual(r.calls, ['pin mark-a "a"']);
  await r.draw({ running: true });
  await r.draw({ rows: [record('a')] });
  await r.draw({ rows: [record('a')], sent: [] });
  assert.deepEqual(r.calls, ['pin mark-a "a"']);
});

test('while a reply runs it goes to the end, stays there while the computer keeps it, and to the top once, when its record is there', async () => {
  const r = await rig();
  await r.draw({ running: true });
  r.send('a', { remoteId: 'q1' });
  assert.deepEqual(r.calls, ['end']);
  await r.draw({ held: [{ id: 'q1' }] });
  await r.draw({ running: false, held: [{ id: 'q1' }] });
  assert.deepEqual(r.calls, ['end'], 'the turn ended and the message still waits: nothing moves');
  await r.draw({ running: true, held: [], rows: [record('a')] });
  assert.deepEqual(r.calls, ['end', 'pin row mark-a']);
  await r.draw({ sent: [] });
  await r.draw({ sent: [] });
  assert.deepEqual(r.calls, ['end', 'pin row mark-a']);
});

test('a reader who left the end meanwhile stays where they are, also after they are back at the end', async () => {
  const r = await rig();
  await r.draw({ running: true });
  r.send('a');
  r.at.left = true;
  await r.draw({ rows: [record('a')] });
  r.at.left = false;
  await r.draw({ rows: [record('a')] });
  assert.deepEqual(r.calls, ['end']);
});

test('a turn the phone had not heard of holds the message: the pin gives way to the end, unless the reader has the list already', async () => {
  const r = await rig();
  r.send('a', { remoteId: 'q1' });
  await r.draw({ running: true, held: [{ id: 'q1' }] });
  await r.draw({ running: true, held: [{ id: 'q1' }] });
  assert.deepEqual(r.calls, ['pin mark-a "a"', 'end']);
  await r.draw({ held: [], rows: [record('a')] });
  assert.deepEqual(r.calls, ['pin mark-a "a"', 'end', 'pin row mark-a']);
  const other = await rig();
  other.send('b', { remoteId: 'q2' });
  other.at.pinned = false;
  other.at.left = true;
  await other.draw({ running: true, held: [{ id: 'q2' }] });
  await other.draw({ held: [], rows: [record('b')] });
  assert.deepEqual(other.calls, ['pin mark-b "b"']);
});

test('of two messages that wait only the newest one is taken to the top', async () => {
  const r = await rig();
  await r.draw({ running: true });
  r.send('a');
  r.send('b');
  await r.draw({ rows: [record('a')] });
  assert.deepEqual(r.calls, ['end', 'end']);
  await r.draw({ rows: [record('a'), record('b')] });
  assert.deepEqual(r.calls, ['end', 'end', 'pin row mark-b']);
});

test('a page that cannot find a row goes on following its end when the message that waited is sent', async () => {
  const r = await rig(false);
  await r.draw({ running: true });
  r.send('a');
  await r.draw({ rows: [record('a')] });
  assert.deepEqual(r.calls, ['end']);
});

test('a message of files alone has no bubble to wait for: the chat follows its end', async () => {
  const r = await rig();
  await r.draw({ running: true });
  r.send('a');
  await r.draw({ sent: [], rows: [record('other')] });
  assert.deepEqual(r.calls, ['end']);
});

const row = (id: string, role: string, text: string) => ({ id, phoneId: id, role, text });
const saved = [row('u1', 'user', 'first'), row('a1', 'assistant', 'the reply so far')];

/** The chat page on a scripted computer; `turn`: what the chat is doing when it opens. */
async function openPage(turn: string) {
  let follow: ((event: any) => void) | undefined;
  const rig = scripted((m) =>
    m === 'chat.follow'
      ? { rev: 1, feedSeq: 1, session: { turn, cards: [], queue: [] }, itemsShape: 'rows', items: saved }
      : m === 'chat.send'
        ? { sent: true }
        : undefined,
  );
  const onEvent = rig.runtime.onEvent;
  rig.runtime.onEvent = (listener: any) => ((follow = listener), onEvent?.(listener) ?? (() => undefined));
  const { host, render } = mount();
  let draft = '';
  const draw = () =>
    render(
      createElement(Thread, {
        runtime: rig.runtime,
        chatId: 'c',
        back: () => {},
        drafts: fakeDraft(draft, { set: (v: string) => (draft = v), clear: () => (draft = '') }),
      }),
    );
  await draw();
  await flush();
  assert.ok(follow, 'the chat follows its events');
  return {
    host,
    marks: () => [...host.querySelectorAll('[data-mark]')].map((m) => m.getAttribute('data-mark')),
    say: (event: object) => act(async () => follow!({ kind: 'event', chatId: 'c', ...event })),
    surface: (mode: string) => act(async () => lastSurface().onState({ nativeEvent: { following: mode !== 'free', away: false, mode } })),
    send: async (text: string) => {
      draft = text;
      await draw();
      await click('Send message');
      await flush();
    },
  };
}
const moves = () => seen.calls.filter((c) => c !== 'scrollTo 0');

test('the chat page: a message sent under a running reply is drawn with the same mark in the computer queue, and pinned when the computer sends it', async () => {
  const page = await openPage('running');
  await page.send('and this');
  assert.deepEqual(moves(), ['toEnd'], 'not pinned: a reply still grows above it');
  await page.say({ ev: 'session.patch', rev: 2, patch: { queue: [{ id: 'q1', text: 'and this', mine: true }] } });
  await flush();
  const waiting = page.marks();
  assert.equal(waiting.length, 1, `one bubble stands for it, and the message above it takes nothing: ${waiting.join()}`);
  assert.match(page.host.querySelector('[data-mark]')!.parentElement!.textContent!, /and this/);
  await page.surface('following');
  await page.say({ ev: 'session.patch', rev: 3, patch: { queue: [] } });
  await page.say({ ev: 'turn.state', feedSeq: 2, turnId: 't2', status: 'inProgress', started: true, live: true });
  await page.say({
    ev: 'items.append',
    feedSeq: 3,
    turnId: 't2',
    live: true,
    items: [{ id: 'm9', type: 'userMessage', content: [{ type: 'text', text: 'and this' }] }],
  });
  // the events of one frame are shown together at its end
  await waitFor(async () => (await flush(), seen.calls.some((c) => c.startsWith('pin '))));
  assert.deepEqual(seen.calls.slice(-2), ['toEnd', `pin ${waiting[0]}`], 'the same mark');
});

test('the chat page: a pinned message that turns out to wait behind another one goes to the end with it, each under its own mark', async () => {
  const page = await openPage('completed');
  await page.send('and this');
  const pin = moves().at(-1)!;
  assert.match(pin, /^pin /);
  await page.surface('pinned');
  const queue = [
    { id: 'q0', text: 'typed on the computer', mine: true },
    { id: 'q1', text: 'and this', mine: true },
  ];
  await page.say({ ev: 'session.patch', rev: 2, patch: { turn: 'running', queue } });
  await waitFor(async () => (await flush(), moves().at(-1) === 'toEnd'));
  assert.deepEqual(page.marks(), ['q0', pin.slice(4)]);
});
