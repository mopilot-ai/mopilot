// The dialog for a message to another chat, opened again (src/components/thread/PeerMessages.tsx): it keeps the chat chosen for the kept draft.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { installNativeStub } from './support/ports/native.ts';
import { stubStore } from './support/stubs.ts';

const { createElement, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const state: any = { route: { name: 'thread', id: 'A' }, threads: {}, momoChats: {} };
let chats = [
  { id: 'B', title: 'Target' },
  { id: 'C', title: 'Other' },
];
installNativeStub({
  peer: {
    directory: async () => ({ chats, nextCursor: null }),
    snapshot: async () => [],
    capabilities: async () => ({ peerTools: { available: true, reason: null } }),
    onChanged: () => () => {},
  },
});
stubStore({ navigate: () => {}, openInSplit: () => {}, toast: () => {}, useStore: (f: any) => f(state), threadTitle: (t: any) => t.title });
const { PeerMessages } = await import('../src/components/thread/PeerMessages.tsx');
const { peerDraft } = await import('../src/lib/peerDrafts.ts');
const { markWindowReady } = await import('../src/lib/windowReady.ts');
markWindowReady();

test('opened again with nobody named, the dialog keeps the chat chosen for the kept draft while it can still be chosen', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host as any);
  await act(async () => root.render(createElement(PeerMessages, { chatId: 'A', readOnly: false })));
  // the composer's + menu asks with an empty recipient
  const open = () =>
    act(async () => {
      window.dispatchEvent(new window.CustomEvent('mopilot:peer-compose', { detail: { sourceChatId: 'A', targetChatId: '' } }) as any);
    });
  const close = () => act(async () => document.body.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
  const select = () => document.body.querySelector('select')!;
  await open();
  assert.equal(select().value, '');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')!.set!.call(select(), 'C');
    select().dispatchEvent(new window.Event('change', { bubbles: true }) as any);
  });
  await close();
  await open();
  assert.equal(select().value, 'C');
  assert.equal(peerDraft('A').target, 'C');
  await close();
  chats = [{ id: 'B', title: 'Target' }];
  await open();
  assert.equal(select().value, '', 'a chat that is gone is not chosen');
  await act(() => root.unmount());
  host.remove();
});
