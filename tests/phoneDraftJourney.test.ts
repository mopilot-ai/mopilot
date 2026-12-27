// The whole way of an unsent message through the phone app (#6451): typed in a chat, the app is ended by iOS, started again and the chat opened: the words are in the composer; sent, they are not there after the next start; and removing the computer takes them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, click, flush, openComputer } from './support/phone/component-kit';
import { mount, online } from './support/phone/newChatSheet';
const keptPath = '../mobile/src/presentation/keptDrafts';
const { createKeptDrafts } = await import(keptPath);

const table = new Map<string, string>();
const store = {
  rows: async () => [...table].map(([key, value]) => ({ key, value })),
  write: async (key: string, value: string) => void (table.delete(key), table.set(key, value)),
  remove: async (key: string) => void table.delete(key),
  keys: async () => [...table.keys()],
};
const crypto = {
  key: async () => new Uint8Array(32),
  randomBytes: (n: number) => new Uint8Array(n),
  seal: (_k: Uint8Array, _n: Uint8Array, plain: Uint8Array) => plain,
  open: (_k: Uint8Array, _n: Uint8Array, box: Uint8Array) => box,
};
/** The app started anew over the same phone storage. */
async function start(snap: object = {}) {
  const keeper = createKeptDrafts({ store, crypto });
  const m = await mount(() => undefined, { keptDrafts: Promise.resolve(keeper) }, { ...online, ...snap });
  return { ...m, keeper };
}
const composer = (host: HTMLElement) =>
  [...host.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-screen^="chat:"] input, [data-screen^="chat:"] textarea')].at(
    -1,
  )!;
async function type(host: HTMLElement, text: string) {
  const field = composer(host);
  const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!;
  await act(async () => {
    set.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await flush();
}

test('words typed in a chat are in its composer after iOS ended the app, not after they were sent, and go with their computer', async () => {
  const first = await start();
  await click('Open chat A chat');
  await type(first.host, 'please also run the tests');
  await first.keeper.flush();
  const second = await start();
  await click('Open chat A chat');
  assert.equal(composer(second.host).value, 'please also run the tests');
  const sent: string[] = [];
  second.s.runtime.send = ((_chat: string, text: string) => (sent.push(text), 'm1')) as any;
  await click('Send');
  await second.keeper.flush();
  assert.deepEqual(sent, ['please also run the tests']);
  assert.equal(table.size, 0);
  const third = await start();
  await click('Open chat A chat');
  assert.equal(composer(third.host).value, '');
  await type(third.host, 'one more thing');
  await third.keeper.flush();
  assert.equal(table.size, 1);
  const last = await start();
  last.s.runtime.unpair = async () => {};
  await click('Settings');
  await openComputer();
  await click('Remove computer');
  await click('Remove');
  await flush();
  assert.equal(table.size, 0);
});
