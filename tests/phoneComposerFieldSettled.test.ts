// The chat's and MoMo's message fields end the draft's wait for the keyboard's late commit when they blur or take focus (#5689).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot } from './support/phone/component-kit';
import { mockPhoneUi } from './support/phone/phoneUiMock';
import { createDraftStore } from '../mobile/src/presentation/drafts';

mockPhoneUi();
// variable paths keep React Native's own types out of the root typecheck
const chatPath = '../mobile/src/components/ChatComposer';
const momoPath = '../mobile/src/screens/MomoChat';
const flagPath = '../mobile/src/ui/chatFlag';
const { ChatComposer } = await import(chatPath);
const { MomoDraftComposer } = await import(momoPath);
const { bindChatFlag } = await import(flagPath);

const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
  bindChatFlag(() => false);
});

async function render(element: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(element));
  return host.querySelector('input, textarea') as any;
}

/** Sends the marked words, then reports the commit late and ends editing with `end`; a retype after that must be kept. */
async function journey(element: (drafts: any) => any, end: '__blur' | '__focus') {
  const drafts = createDraftStore().of('a');
  drafts.typed('h ii');
  const field = await render(element(drafts));
  await act(async () => drafts.clear('h ii'));
  await act(async () => drafts.typed('hii'));
  assert.equal(drafts.get(), '', 'the commit does not refill the composer');
  await act(async () => field[end]({ nativeEvent: {} }));
  await act(async () => drafts.typed('hii'));
  assert.equal(drafts.get(), 'hii', 'once the field is settled the same words are typing');
}

const chat = (drafts: any) =>
  createElement(ChatComposer, {
    drafts,
    request: async () => ({}),
    chatId: 'c',
    items: [],
    busy: false,
    send: () => true,
    guard: (go: () => void) => go,
    onVoiceBusy: () => {},
    placeholder: 'Message this chat',
    focusKey: 'message',
    autoFocus: false,
    running: false,
    stopDisabled: false,
    menuOpen: false,
  });

for (const ui of ['classic', 'v2'])
  for (const end of ['__blur', '__focus'] as const)
    test(`the ${ui} chat composer: ${end.slice(2)} ends the wait`, async () => {
      bindChatFlag(() => ui === 'v2');
      await journey(chat, end);
    });

for (const end of ['__blur', '__focus'] as const)
  test(`MoMo's composer: ${end.slice(2)} ends the wait`, async () => {
    await journey(
      (drafts) => createElement(MomoDraftComposer, { drafts, working: false, disabled: false, send: () => {}, stop: () => {} }),
      end,
    );
  });
