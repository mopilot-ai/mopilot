// A tapped notification while something else is on screen: its chat comes to the front of whatever page was open over the last one, and the last tap is the one that counts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, click, flush } from './support/phone/component-kit';
import { fakeMedia } from './support/phone/m3';
import { mount, online } from './support/phone/newChatSheet';

const CAN = {
  capabilities: { methods: ['diff.list', 'scheduled.list', 'pty.open', 'pty.write'], permissionCeiling: 'auto-review', mirrors: true },
};
const chats = [
  { id: 'c1', title: 'Fix the build', state: 'idle' },
  { id: 'c2', title: 'Ship it', state: 'idle' },
];

async function app(props: object = {}, snapshot: object = {}) {
  let ui: any = { step: 'granted', busy: false, target: null, prefs: {}, notice: null, token: null };
  const listeners = new Set<() => void>();
  const push: any = {
    ui: () => ui,
    subscribe: (f: () => void) => (listeners.add(f), () => listeners.delete(f)),
    start: async () => {},
    stop: () => {},
    consumeTarget: () => void (ui = { ...ui, target: null }),
    setOpenChat: () => {},
    signOut: async () => {},
  };
  const m = await mount(
    (method) =>
      method === 'machine.hello'
        ? CAN
        : method === 'chats.recent'
          ? { chats }
          : method === 'diff.list'
            ? { files: [] }
            : method === 'scheduled.list'
              ? { items: [] }
              : undefined,
    { push, ...props },
    { ...online, relinks: 0, ...snapshot },
  );
  const tap = async (target: object) => {
    ui = { ...ui, target };
    await act(async () => listeners.forEach((f) => f()));
    await flush();
  };
  const stack = () => m.host.querySelector('[data-stack]')!.getAttribute('data-stack');
  return { ...m, tap, stack };
}

test('a tap for another chat while Changes is open shows that chat, not Changes of it', async () => {
  const a = await app();
  await click('Open chat Fix the build');
  await click('Chat menu');
  await click('Changes');
  assert.equal(a.stack(), 'home chat:c1 review:c1');
  await a.tap({ pairId: 'p', chatId: 'c2' });
  assert.equal(a.stack(), 'home chat:c2');
});

test('a tap while New chat is open opens its chat in front of it', async () => {
  const a = await app({ media: fakeMedia().media });
  await click('Start a new chat');
  assert.match(a.stack()!, /newChat/);
  await a.tap({ pairId: 'p', chatId: 'c2' });
  assert.equal(a.stack(), 'home chat:c2');
});

test('of two taps the last one counts: the choice of another computer that is still on its way ends', async () => {
  const pairs = [...online.pairs, { pairId: 'p2', macId: 'm2', name: 'Laptop' }];
  const a = await app({}, { pairs });
  const chosen: string[] = [];
  // a choice that neither lands nor fails
  a.s.runtime.connect = (pair: string) => (chosen.push(pair), new Promise(() => undefined));
  await a.tap({ pairId: 'p2', chatId: 'c9' });
  assert.deepEqual(chosen, ['p2']);
  await a.tap({ pairId: 'p', chatId: 'c1' });
  assert.equal(a.stack(), 'home chat:c1');
  // the runtime ends an older choice when a newer one is made, also when that is for the computer already chosen (tests/mobileStackChoice.test.ts)
  assert.equal(chosen.at(-1), 'p');
});

test('a tap whose computer cannot be reached now keeps the page, and the next tap goes on as usual', async () => {
  const pairs = [...online.pairs, { pairId: 'p2', macId: 'm2', name: 'Laptop' }];
  const a = await app({}, { pairs });
  a.s.runtime.connect = async () => {
    throw new Error('relay connection failed');
  };
  await a.tap({ pairId: 'p2', chatId: 'c9' });
  assert.equal(a.stack(), 'home');
  await a.tap({ pairId: 'p', chatId: 'c1' });
  assert.equal(a.stack(), 'home chat:c1');
});
