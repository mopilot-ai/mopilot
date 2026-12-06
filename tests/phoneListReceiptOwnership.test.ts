// A provisional start belongs to its list key; only canonical replies or an explicit archive retire its row.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement, createRoot } from './support/phone/component-kit';

const path = '../mobile/src/useChatList';
const { useChatList, LIST_REREAD_MS } = await import(path);

async function mount() {
  let key = 'first';
  let owner = 'old link';
  let live: { id: string }[] = [];
  let events!: (event: { ev: string }) => void;
  let list: ReturnType<typeof useChatList>;
  const asks: string[] = [];
  const runtime = {
    snapshot: () => ({ phase: 'online' }),
    request: async () => (asks.push(owner), { chats: live }),
    onEvent: (listener: typeof events) => ((events = listener), () => undefined),
  };
  const setError = () => undefined;
  const lifetime = { current: 0 };
  const reads = { current: 0 };
  const who = () => owner;
  function Sample() {
    list = useChatList({ runtime, setError, lifetime, reads, owner: who, key });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  const render = () => act(async () => root.render(createElement(Sample)));
  await render();
  const brief = (id: string) => ({ id, title: id });
  return {
    show: () => list.display?.map((row: { id: string }) => row.id) ?? [],
    remember: (id: string) => act(async () => list.rememberStart(brief(id))),
    forget: (id: string) => act(async () => list.forgetStart(id)),
    reply: (ids: string[]) =>
      act(async () => {
        live = ids.map(brief);
        await list.read(false, owner);
      }),
    changed: () => act(async () => events({ ev: 'chats.changed' })),
    use: (next: string) => {
      owner = next;
    },
    changeKey: (next: string) => {
      key = next;
      return render();
    },
    asks,
    close: () => act(async () => root.unmount()),
  };
}

test('a receipt paints even before the first list, stays across an unrelated reply and can be explicitly forgotten', async () => {
  const v = await mount();
  try {
    await v.forget('not held');
    await v.remember('pending');
    assert.deepEqual(v.show(), ['pending']);
    await v.reply(['canonical']);
    assert.deepEqual(v.show(), ['pending', 'canonical']);
    await v.forget('pending');
    assert.deepEqual(v.show(), ['canonical']);
    await v.changeKey('somewhere else');
    assert.deepEqual(v.show(), []);
  } finally {
    await v.close();
  }
});

test('the new computer’s invalidation replaces a still-queued old invalidation and reads once', async () => {
  const v = await mount();
  try {
    await v.changed();
    v.use('new link');
    await v.changed();
    await act(async () => new Promise((resolve) => setTimeout(resolve, LIST_REREAD_MS + 15)));
    assert.deepEqual(v.asks, ['new link']);
  } finally {
    await v.close();
  }
});
