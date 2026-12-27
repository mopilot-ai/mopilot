// An empty chat list says so in one line (the new-chat capsule under it is the next step); a read that failed says that instead, and a list that is still loading claims nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';

const listPath = '../mobile/src/screens/ChatList';
const appPath = '../mobile/src/MobileApp';
const { ChatList } = await import(listPath);
const { MobileApp } = await import(appPath);

async function mount(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  await flush();
  return {
    host,
    text: () => host.textContent!,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
const list = (props: object) => createElement(ChatList, { chats: [], failed: false, busy: false, open: () => {}, ...props });

test('no chats is one line, a failed read says so, and a list on its way claims nothing', async () => {
  const empty = await mount(list({}));
  assert.equal(empty.text(), 'No chats yet.');
  await empty.done();
  for (const chats of [[], null]) {
    const failed = await mount(list({ failed: true, chats }));
    assert.equal(failed.text(), 'Could not load chats. Pull down to try again.');
    await failed.done();
  }
  const loading = await mount(list({ chats: null }));
  assert.equal(loading.text(), '', 'bars in the place of the rows, no words');
  await loading.done();
});

test('the home of a computer with no chats offers a new one under the line', async () => {
  const online = {
    phase: 'online',
    generation: 1,
    user: { id: 'u', name: 'Dana' },
    pairs: [{ pairId: 'p', macId: 'm', name: 'Studio Mac' }],
    selectedPair: 'p',
    error: null,
  };
  const s = scripted((m: string) => (m === 'chats.recent' ? { chats: [] } : undefined), online as never);
  s.runtime.start = async () => {};
  const v = await mount(createElement(MobileApp, { runtime: s.runtime }));
  assert.match(v.text(), /No chats yet\./);
  assert.ok(v.host.querySelector('button[aria-label="New chat"]') ?? /Start a new chat/.exec(v.text()));
  await v.done();
});
