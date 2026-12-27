// A tap on a notification of a chat this phone has in the list it keeps: the chat opens at once, with its computer on screen and whether or not that one can be reached; no computer is asked for its list.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, flush } from './support/phone/component-kit';
import { controllerRig, tick } from './support/phone/push-controller-rig';
import { mount, online } from './support/phone/newChatSheet';
const routePath = '../mobile/src/push/route';
const refPath = '../mobile/src/push/chatRef';
const { locateTarget } = await import(routePath);
const { chatRef } = await import(refPath);

const push = (ref: string, kind = 'turnDone') => ({ kind, ref, count: 1 }) as any;

test('the lists this phone keeps are looked through first, on every computer; only an unknown handle asks one', async () => {
  const asked: string[] = [];
  let live = true;
  const locator = {
    pairs: ['p1', 'p2'],
    known: async (pair: string) => (pair === 'p2' ? ['a', 'b'] : []),
    chatIds: async (pair: string) => (asked.push(pair), pair === 'p2' ? ['new'] : []),
    current: () => live,
  };
  assert.deepEqual(await locateTarget(push(chatRef('p2', 'b')), locator), { pairId: 'p2', chatId: 'b' });
  assert.deepEqual(asked, []);
  assert.deepEqual(await locateTarget(push(chatRef('p2', 'new')), locator), { pairId: 'p2', chatId: 'new' });
  assert.deepEqual(asked, ['p1', 'p2']);
  live = false;
  assert.equal(await locateTarget(push(chatRef('p2', 'b')), locator), null, 'a newer tap took over');
});

test('the tap names its chat with every computer away; a list that cannot be read is no list', async () => {
  const lists: Record<string, () => Promise<string[]>> = {
    p_a: () => Promise.reject(new Error('no key')),
    p_b: async () => ['c7'],
  };
  const r = controllerRig({ pairs: ['p_a', 'p_b'], knownChats: (_user: string, pair: string) => lists[pair]() });
  await r.ctl.start();
  r.handlers.tap(push(chatRef('p_b', 'c7')));
  for (let i = 0; i < 4; i++) await tick();
  assert.deepEqual(r.ctl.ui().target, { pairId: 'p_b', chatId: 'c7' });
  assert.deepEqual(
    r.log.filter((l: string) => l.startsWith('connect')),
    [],
  );
});

/** The app with a push controller whose tapped target the test sets. */
async function app(snap: object, props: object = {}) {
  let ui: any = { step: 'granted', busy: false, target: null, prefs: {}, notice: null, token: null };
  const listeners = new Set<() => void>();
  const push: any = {
    ui: () => ui,
    subscribe: (f: () => void) => (listeners.add(f), () => listeners.delete(f)),
    start: async () => {},
    stop: () => {},
    consumeTarget: () => {
      ui = { ...ui, target: null };
    },
    setOpenChat: () => {},
    signOut: async () => {},
  };
  const pairs = [...online.pairs, { pairId: 'p2', macId: 'm2', name: 'Laptop' }];
  const m = await mount(() => undefined, { push, ...props }, { ...online, relinks: 0, pairs, ...snap });
  const chosen: string[] = [];
  m.s.runtime.connect = async (pair: string) => {
    chosen.push(pair);
    throw new Error('Computer is offline');
  };
  const tap = async (target: object) => {
    ui = { ...ui, target };
    await act(async () => listeners.forEach((f) => f()));
    await flush();
  };
  const stack = () => m.host.querySelector('[data-stack]')!.getAttribute('data-stack');
  return { ...m, chosen, tap, stack, target: () => ui.target };
}
const waiting = (pairId: string) => ({ selectedPair: pairId, phase: 'offline', reconnect: { pairId, attempt: 0, nextAt: null } });

test('the computer of the chat is put on screen and the chat opens while that one is still on its way', async () => {
  const a = await app({});
  await a.tap({ pairId: 'p2', chatId: 'c9' });
  assert.deepEqual(a.chosen, ['p2']);
  assert.equal(a.stack(), 'home');
  await a.change({ ...waiting('p2'), generation: 2 });
  assert.equal(a.stack(), 'home chat:c9');
  assert.equal(a.target(), null, 'a tap opens its chat once');
  assert.deepEqual([...new Set(a.chosen)], ['p2']);
});

test('at launch the choice the app makes by itself does not win over the tap; the chat of the computer that is waited for opens at once', async () => {
  const a = await app({ phase: 'ready', selectedPair: null, resuming: true });
  await a.tap({ pairId: 'p2', chatId: 'c9' });
  assert.deepEqual(a.chosen, ['p2']);
  await a.change({ ...waiting('p'), resuming: false });
  assert.deepEqual(a.chosen, ['p2', 'p2'], 'asked for again');
  await a.change({ ...waiting('p2'), generation: 2 });
  assert.equal(a.stack(), 'home chat:c9');
  const same = await app(waiting('p'));
  await same.tap({ pairId: 'p', chatId: 'c1' });
  assert.deepEqual([same.stack(), [...new Set(same.chosen)]], ['home chat:c1', ['p']], 'an open chat tries its computer at once');
});
