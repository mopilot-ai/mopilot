// The new-chat page's next step (flag `ui.emptyHints`): only with no chat at all, never while the list is still being read or on a temporary chat; the phone link only for an account with Mobile Remote and no phone yet, and it opens Connect your phone.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import * as react from 'react';
import { mockSource, stubStore } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';

const f: any = {};
const reset = () =>
  Object.assign(f, {
    on: true,
    settled: true,
    phone: { available: true, paired: 0 },
    opened: 0,
    state: { threadOrder: [], newChatTemporary: false },
  });
reset();
stubStore({ useStore: (s: any) => s(f.state) });
mockSource('src/store/sidebarSnapshot.ts', { useListsSettled: () => f.settled });
mockSource('src/lib/phoneEntry.ts', { usePhoneEntry: () => f.phone, openConnectPhone: () => void f.opened++ });
installNativeStub({ flags: { isEnabled: (key: string) => key === 'ui.emptyHints' && f.on } });

const { act, createElement } = react;
const { createRoot } = await import('react-dom/client');
const { HomeNextStep } = await import('../src/components/pages/HomeNextStep.tsx');

let root: ReturnType<typeof createRoot> | null = null;
let box: HTMLElement;
async function render(change: object = {}) {
  Object.assign(f, change);
  box = document.createElement('div');
  document.body.append(box);
  root = createRoot(box);
  await act(async () => root!.render(createElement(HomeNextStep)));
  return box.textContent;
}
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  box?.remove();
  reset();
});

test('with no chat it teaches the next step, and the link opens Connect your phone', async () => {
  assert.equal(await render(), 'Type a task above to start a chat. Connect your phone to hand one off.');
  await act(async () => (box.querySelector('button') as HTMLButtonElement).click());
  assert.equal(f.opened, 1);
});

for (const [name, phone] of [
  ['an account without Mobile Remote', { available: false, paired: 0 }],
  ['a Mac with a phone already', { available: true, paired: 1 }],
] as const)
  test(`${name} gets no phone link`, async () => {
    assert.equal(await render({ phone }), 'Type a task above to start a chat.');
    assert.equal(box.querySelector('button'), null);
  });

test("MoMo's and a bot's own chats are no chat of a list: the hint still shows", async () => {
  const text = await render({
    state: { threadOrder: ['m', 'b'], momoChats: { m: 'main' }, botChats: { b: 'bot1' }, newChatTemporary: false },
  });
  assert.match(text!, /Type a task above/);
});

for (const [name, change] of [
  ['the flag is off', { on: false }],
  ['a list has not answered', { settled: false }],
  ['there is a chat', { state: { threadOrder: ['a'], newChatTemporary: false } }],
  ['the new chat is temporary', { state: { threadOrder: [], newChatTemporary: true } }],
] as const)
  test(`nothing shows while ${name}`, async () => assert.equal(await render(change), ''));
