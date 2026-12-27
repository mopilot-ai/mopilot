// What the queue tray offers beyond a row's own buttons (src/components/composer/queueControls.ts, QueuedList.tsx):
// Steer only where the agent takes a mid-turn message, reorder by drag, keys and menu, and pause. Data is made up.
import { test, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { mockSource, stubStore } from './support/stubs.ts';

const calls: unknown[][] = [];
const notices: unknown[][] = [];
mockSource('src/components/pages/settings/Connections.tsx', { openSshTerminal: () => assert.fail('no terminal here') });
let queue: any[] = [];
let turn = 'running';
let paused = false;
let steer: string | null = 'native';
let machine: unknown = null;
let fails = false;
const session = () => ({ queue, turn, queuePaused: paused });
mock.module('../src/store/session/useSession.ts', {
  namedExports: {
    flushSessionPatches: () => {},
    useSession: session,
    useSessionField: (_id: unknown, pick: (s: unknown) => unknown) => pick(session()),
  },
});
mock.module('../src/store/session/useCaps.ts', {
  namedExports: { useChatCaps: () => ({ loaded: steer !== null, caps: { steer: { state: steer } } }) },
});
mock.module('../src/lib/chatMachine.ts', { namedExports: { useChatMachine: () => ({ machine, pending: false }) } });
const act_ =
  (name: string) =>
  async (...args: unknown[]) => {
    calls.push([name, ...args]);
    if (fails) throw new Error('main refused');
    return true;
  };
stubStore({
  removeQueued: act_('remove'),
  sendQueuedNow: act_('send'),
  moveQueued: act_('move'),
  pauseQueue: act_('pause'),
  sendAllQueued: async (...args: unknown[]) => {
    calls.push(['sendAll', ...args]);
    return { status: 'sent' };
  },
  toast: (...a: unknown[]) => notices.push(a),
  useStore: (sel: (s: unknown) => unknown) => sel({ authoredInputs: {}, segments: {} }),
});
const { createElement, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { QueuedList } = await import('../src/components/composer/QueuedList.tsx');
const { QUEUED_ROW_TYPE } = await import('../src/components/composer/queueControls.ts');

const msg = (id: string) => ({ id, text: `message ${id}`, attachments: [], opts: {}, origin: null, queuedAt: 0 });
let root: ReturnType<typeof createRoot> | null = null;
let host: HTMLElement;
async function render(threadId = 'chat') {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(QueuedList, { threadId })));
}
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  host.remove();
  calls.length = 0;
  notices.length = 0;
  turn = 'running';
  paused = false;
  steer = 'native';
  machine = null;
  fails = false;
});
const rows = () => [...host.querySelectorAll<HTMLElement>('.queue-row')];
const steerLabels = () => [...host.querySelectorAll('.queue-row .queue-steer')].map((b) => b.textContent);
const items = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const click = (el: Element | undefined | null) => act(async () => (el as HTMLElement).click());
async function menu(row: number) {
  await click(rows()[row].querySelector('[aria-label="Queued message actions"]'));
  return items().map((e) => e.textContent);
}
const choose = async (row: number, name: string) => {
  await menu(row);
  await click(items().find((e) => e.textContent === name));
};

test('Steer shows only where the agent takes a mid-turn message; with no turn the row sends', async () => {
  queue = [msg('a')];
  steer = 'none';
  await render();
  assert.deepEqual(steerLabels(), []);
  await act(async () => root!.unmount());
  turn = 'idle';
  root = createRoot(host);
  await act(async () => root!.render(createElement(QueuedList, { threadId: 'chat' })));
  assert.deepEqual(steerLabels(), ['Send']);
});

test('the menu moves a row and pauses the queue', async () => {
  queue = [msg('a'), msg('b'), msg('c')];
  await render();
  assert.deepEqual(await menu(0), ['Copy', 'Move down', 'Pause queue']);
  await click(items().find((e) => e.textContent === 'Move down'));
  await choose(1, 'Move up');
  await choose(1, 'Move down');
  await choose(2, 'Pause queue');
  assert.deepEqual(calls, [
    ['move', 'chat', 'a', 'c'],
    ['move', 'chat', 'b', 'a'],
    ['move', 'chat', 'b', null],
    ['pause', 'chat', true],
  ]);
  assert.equal(host.querySelector('.queue-paused'), null);
});

test('a paused queue says so, resumes from that line or the menu, and a refusal is said', async () => {
  queue = [msg('a')];
  paused = true;
  await render();
  assert.match(host.querySelector('.queue-paused')!.textContent!, /Queue paused/);
  assert.deepEqual(await menu(0), ['Copy', 'Resume queue'], 'one message has nowhere to move');
  await click(items().find((e) => e.textContent === 'Resume queue'));
  fails = true;
  await click(host.querySelector('.queue-paused button'));
  assert.deepEqual(calls, [
    ['pause', 'chat', false],
    ['pause', 'chat', false],
  ]);
  assert.match(String(notices.at(-1)?.[0]), /Could not resume the queue/);
});

function key(row: number, k: string, altKey: boolean) {
  const event = new window.KeyboardEvent('keydown', { key: k, altKey, bubbles: true, cancelable: true });
  return act(async () => void rows()[row].querySelector('.queue-text')!.dispatchEvent(event));
}

test('Alt with an arrow moves the focused row, and only where there is room', async () => {
  queue = [msg('a'), msg('b')];
  await render();
  await key(0, 'ArrowUp', true);
  await key(0, 'ArrowDown', false);
  await key(0, 'x', true);
  assert.deepEqual(calls, []);
  await key(0, 'ArrowDown', true);
  assert.deepEqual(calls.splice(0), [['move', 'chat', 'a', null]]);
  fails = true;
  await key(1, 'ArrowUp', true);
  assert.deepEqual(calls, [['move', 'chat', 'b', 'a']]);
  assert.match(String(notices.at(-1)?.[0]), /Could not move the message/);
});

async function drag(row: number, type: string, data: Record<string, string>, y = 0) {
  const event = new window.Event(type, { bubbles: true, cancelable: true }) as any;
  event.clientY = y;
  event.dataTransfer = {
    types: Object.keys(data),
    getData: (t: string) => data[t] ?? '',
    setData: (t: string, v: string) => (data[t] = v),
    effectAllowed: 'all',
  };
  await act(async () => void rows()[row].dispatchEvent(event));
  return event.defaultPrevented as boolean;
}

test('a row dragged onto another lands above or below it by where it is dropped', async () => {
  queue = [msg('a'), msg('b'), msg('c')];
  await render();
  for (const row of rows()) row.getBoundingClientRect = () => ({ top: 0, height: 40 }) as DOMRect;
  const data: Record<string, string> = {};
  await drag(2, 'dragstart', data);
  assert.deepEqual(data, { [QUEUED_ROW_TYPE]: 'c' });
  assert.equal(await drag(0, 'dragover', data, 5), true);
  assert.ok(rows()[0].classList.contains('queue-drop-before'));
  await drag(0, 'dragover', data, 35);
  assert.ok(rows()[0].classList.contains('queue-drop-after'));
  await drag(0, 'dragleave', data);
  assert.equal(rows()[0].className.includes('queue-drop'), false);
  await drag(0, 'drop', data, 5);
  await drag(0, 'drop', data, 35);
  // where it already is, onto itself, a row of another chat, and the last place
  await drag(1, 'drop', data, 35);
  await drag(2, 'drop', data, 5);
  await drag(1, 'drop', { [QUEUED_ROW_TYPE]: 'elsewhere' }, 5);
  await drag(2, 'drop', { [QUEUED_ROW_TYPE]: 'a' }, 35);
  await drag(0, 'dragend', data);
  assert.deepEqual(calls, [
    ['move', 'chat', 'c', 'a'],
    ['move', 'chat', 'c', 'b'],
    ['move', 'chat', 'a', null],
  ]);
  // a file dragged over the tray is none of its business
  assert.equal(await drag(0, 'dragover', { Files: '' }), false);
  assert.equal(await drag(0, 'drop', { Files: '' }), false);
});

test("a machine's queue neither moves nor pauses here", async () => {
  queue = [msg('a'), msg('b')];
  machine = { id: 'm' };
  await render();
  assert.equal(rows()[0].getAttribute('draggable'), null);
  assert.deepEqual(await menu(0), ['Copy']);
});

test('before main has said what the chat can do, a Codex chat offers Steer', async () => {
  queue = [msg('a')];
  steer = null;
  await render();
  assert.deepEqual(steerLabels(), ['Steer']);
});

test('before main has said, a basic-harness chat offers no Steer', async () => {
  queue = [msg('a')];
  steer = null;
  await render('acp:qwen:session-1');
  assert.deepEqual(steerLabels(), []);
});

test('Send all shows with two messages that can join, on this Mac only, and asks main to join them', async () => {
  queue = [msg('a'), msg('b')];
  await render();
  const button = () => [...host.querySelectorAll<HTMLButtonElement>('.queue-all button')];
  assert.deepEqual(
    button().map((b) => b.textContent),
    ['Send all'],
  );
  await click(button()[0]);
  assert.deepEqual(calls, [['sendAll', 'chat']]);
  // one message, a held message among two, and a machine's queue offer nothing to join
  await act(async () => root!.unmount());
  queue = [msg('a')];
  await render();
  assert.equal(button().length, 0);
  await act(async () => root!.unmount());
  queue = [msg('a'), { ...msg('b'), waitingFor: 'host' }];
  await render();
  assert.equal(button().length, 0);
  await act(async () => root!.unmount());
  queue = [msg('a'), msg('b')];
  machine = { id: 'm' };
  await render();
  assert.equal(button().length, 0);
});
