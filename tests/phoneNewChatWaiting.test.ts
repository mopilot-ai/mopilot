// Why New chat cannot start yet (mobile/src/presentation/newChatWaiting.ts): the cause the waiting page says, from the app's own state; and the page itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot } from './support/phone/component-kit';
const path = '../mobile/src/presentation/newChatWaiting';
const { newChatWaiting } = await import(path);
const pagePath = '../mobile/src/screens/NewChatWaiting';
const { NewChatWaiting } = await import(pagePath);

const base = {
  phase: 'offline',
  user: { id: 'u' },
  pairs: [{ pairId: 'p', name: ' Studio Mac ' }],
  selectedPair: 'p',
  error: null,
  reconnect: null,
  presence: {},
};

test('the first connection attempt, loading and pairing are "connecting": the page waits', () => {
  assert.equal(newChatWaiting({ ...base, reconnect: { attempt: 0, nextAt: null } }).kind, 'connecting');
  assert.equal(
    newChatWaiting({ ...base, phase: 'loading', pairs: [], selectedPair: null }).kind,
    'connecting',
    'before the pairs are read',
  );
  assert.equal(newChatWaiting({ ...base, phase: 'pairing' }).kind, 'connecting');
});

test('each failure names its cause: no computer, not connected, away, error, and a phone that cannot start chats', () => {
  assert.deepEqual(newChatWaiting({ ...base, pairs: [], selectedPair: null }).kind, 'unpaired');
  const idle = newChatWaiting({ ...base, phase: 'ready' });
  assert.deepEqual([idle.kind, idle.pairId, idle.line], ['idle', 'p', 'Studio Mac is paired but not connected.']);
  const off = newChatWaiting({ ...base, reconnect: { attempt: 3, nextAt: 5 } });
  assert.deepEqual([off.kind, off.line], ['offline', 'Studio Mac is not connected. You can start this chat once it is back.']);
  // whose side is away is said in the words every page uses
  const told = (calm: object) =>
    newChatWaiting({ ...base, reconnect: { attempt: 1, nextAt: null }, calm: { line: null, chip: null, ...calm } }).line;
  assert.equal(told({ chip: { kind: 'asleep' } }), 'Studio Mac · Asleep. You can start this chat once it is back.');
  assert.equal(told({ line: { kind: 'reconnecting', text: 'Reconnecting…' } }), 'Reconnecting… You can start this chat once it is back.');
  assert.equal(newChatWaiting({ ...base, selectedPair: null }).pairId, 'p', 'the first paired computer when none is selected');
  assert.equal(newChatWaiting({ ...base, phase: 'error', error: ' The relay refused. ' }).line, 'The relay refused.');
  assert.equal(newChatWaiting({ ...base, phase: 'error' }).line, 'Could not reach Studio Mac.');
  assert.equal(
    newChatWaiting({ ...base, phase: 'error', pairs: [{ pairId: 'p' }] }).line,
    'Could not reach your computer.',
    'a computer with no name',
  );
  assert.equal(newChatWaiting({ ...base, phase: 'online' }).kind, 'unavailable');
});

test('a paired computer the app is about to connect by itself is connecting; one nothing is connecting shows its cause at once', () => {
  assert.equal(newChatWaiting({ ...base, phase: 'ready', resuming: true }).kind, 'connecting');
  assert.equal(newChatWaiting({ ...base, phase: 'ready', resuming: false }).kind, 'idle');
});

test('the page keeps clear of the status bar and the home indicator itself: it stands outside the app’s frame, and its Close stood on the clock', async (tc) => {
  const g = globalThis as { __safeAreaInsets?: object };
  g.__safeAreaInsets = { top: 59, bottom: 34, left: 0, right: 0 };
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  tc.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    delete g.__safeAreaInsets;
  });
  const calls: string[] = [];
  const say = (name: string) => (id?: unknown) => calls.push(typeof id === 'string' ? `${name} ${id}` : name);
  const state = { ...base, reconnect: { attempt: 3, nextAt: 5 } };
  const props = {
    state,
    busy: false,
    error: null,
    back: say('back'),
    connect: say('connect'),
    pair: say('pair'),
    computers: say('computers'),
  };
  await act(async () => root.render(createElement(NewChatWaiting, props)));
  const page = JSON.parse(host.querySelector<HTMLElement>('[data-style]')!.dataset.style!);
  assert.deepEqual([page.paddingTop, page.paddingBottom], [59, 34]);
  for (const button of host.querySelectorAll('button')) await act(async () => button.click());
  assert.deepEqual(calls, ['back', 'connect p', 'computers']);
});
