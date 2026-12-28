// Chat screens through a quiet gap in the connection: the cards, the transcript and MoMo's chat are read again in place and keep what they show, and the computer is told this phone left only once, by the last screen to go.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
const cardsPath = '../mobile/src/remote/useChatCards';
const transcriptPath = '../mobile/src/remote/useFollowedTranscript';
const storePath = '../mobile/src/remote/threadStore';
const momoPath = '../mobile/src/momo/useFollowedChat';
const { useChatCards } = await import(cardsPath);
const { useFollowedTranscript } = await import(transcriptPath);
const { createThreadStore } = await import(storePath);
const { useFollowedChat } = await import(momoPath);

const mounted: any[] = [];
test.afterEach(async () => {
  mock.timers.reset();
  for (const m of mounted.splice(0)) await act(async () => m.root.unmount()), m.host.remove();
});

function link(handler: (method: string, params: any) => unknown) {
  let snap: any = { phase: 'online', selectedPair: 'p', generation: 1, relinks: 0, user: { id: 'u' } };
  const subscribers = new Set<() => void>();
  const events = new Set<(e: any) => void>();
  const calls: [string, any][] = [];
  const runtime: any = {
    snapshot: () => snap,
    subscribe: (f: () => void) => (subscribers.add(f), () => subscribers.delete(f)),
    onEvent: (f: (e: any) => void) => (events.add(f), () => events.delete(f)),
    request: async (method: string, params: any) => {
      calls.push([method, params]);
      return handler(method, params);
    },
  };
  const change = async (next: Record<string, unknown>) => {
    snap = { ...snap, ...next };
    await act(async () => subscribers.forEach((f) => f()));
    await flush();
  };
  return {
    runtime,
    calls,
    events,
    relink: () => change({ relinks: snap.relinks + 1 }),
    change,
    emit: async (e: any) => {
      await act(async () => events.forEach((f) => f(e)));
      await flush();
    },
    count: (method: string) => calls.filter((c) => c[0] === method).length,
  };
}
async function mountHook<T>(use: (props: any) => T, props: any = {}) {
  const seen: { value: T } = { value: undefined as T };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const Probe = (p: any) => ((seen.value = use(p)), null);
  const render = (next: any = props) => act(async () => root.render(createElement(Probe, next)));
  await render();
  await flush();
  return {
    seen,
    render,
    unmount: async () => {
      await act(async () => root.unmount());
      await flush();
    },
  };
}
const snapshotOf = (cards: unknown[] = [], extra: Record<string, unknown> = {}) => ({
  rev: 1,
  feedSeq: 0,
  session: { turn: 'awaitingUser', cards },
  itemsShape: 'rows',
  items: [],
  ...extra,
});
const CARD = { id: 'a', rev: 1, title: 'Run this command?', choices: [{ key: 'once', label: 'Allow once' }] };

test('the cards of a chat stay up while a gap is read again, change with what the computer answers, and are followed once', async () => {
  let answer: unknown = snapshotOf([CARD]);
  const l = link((m) => (m === 'chat.follow' ? answer : {}));
  const v = await mountHook(() => useChatCards(l.runtime, 'c1'));
  assert.equal(v.seen.value.cards.length, 1);
  let release: (x: unknown) => void = () => {};
  const held = new Promise((r) => (release = r));
  const slow = l.runtime.request;
  l.runtime.request = (m: string, p: any) => (m === 'chat.follow' ? (l.calls.push([m, p]), held) : slow(m, p));
  await l.relink();
  assert.equal(l.count('chat.follow'), 2);
  assert.equal(v.seen.value.cards.length, 1, 'the cards stay until the answer');
  assert.equal(v.seen.value.loaded, true);
  answer = snapshotOf([]);
  await act(async () => release(answer));
  await flush();
  assert.equal(v.seen.value.cards.length, 0);
  assert.equal(l.count('chat.unfollow'), 0, 'the sheet is still open: nothing is told to the computer');
  await v.unmount();
  assert.equal(l.count('chat.unfollow'), 1);
});

test('a read again that fails says so, and the cards that were up stay', async () => {
  let fail = false;
  const l = link((m) => {
    if (m === 'chat.follow' && fail) throw new Error('Connection closed');
    return m === 'chat.follow' ? snapshotOf([CARD]) : {};
  });
  const v = await mountHook(() => useChatCards(l.runtime, 'c1'));
  fail = true;
  await l.relink();
  assert.ok(v.seen.value.error);
  assert.equal(v.seen.value.cards.length, 1);
  fail = false;
  await act(async () => v.seen.value.reload());
  await flush();
  assert.equal(v.seen.value.error, null);
});

test('another chat in the same sheet clears the cards at once, and each chat is let go once', async () => {
  const l = link((m, p) => (m === 'chat.follow' ? snapshotOf(p.chatId === 'c1' ? [CARD] : []) : {}));
  const v = await mountHook((p: any) => useChatCards(l.runtime, p.chatId), { chatId: 'c1' });
  assert.equal(v.seen.value.cards.length, 1);
  await v.render({ chatId: 'c2' });
  await flush();
  assert.equal(v.seen.value.cards.length, 0);
  assert.deepEqual(
    l.calls.filter((c) => c[0] === 'chat.unfollow').map((c) => c[1].chatId),
    ['c1'],
  );
  await v.unmount();
  assert.deepEqual(
    l.calls.filter((c) => c[0] === 'chat.unfollow').map((c) => c[1].chatId),
    ['c1', 'c2'],
  );
});

const earlier = { reread: () => undefined, reset: () => undefined };
const resetCards = { current: () => undefined };
const setError = () => undefined;
function transcript(l: ReturnType<typeof link>, store: any = createThreadStore(), extra: Record<string, unknown> = {}) {
  return mountHook(() =>
    useFollowedTranscript({
      store,
      base: l.runtime,
      runtime: l.runtime,
      chatId: 'c1',
      offline: false,
      earlier,
      resetCards,
      setError,
      ...extra,
    }),
  );
}

test('a sheet closing over the chat does not stop the chat under it', async () => {
  const l = link((m) => (m === 'chat.follow' ? snapshotOf([CARD]) : {}));
  const page = await transcript(l);
  const sheet = await mountHook(() => useChatCards(l.runtime, 'c1'));
  await sheet.unmount();
  assert.equal(l.count('chat.unfollow'), 0);
  await page.unmount();
  assert.equal(l.count('chat.unfollow'), 1);
});

test('the transcript is read again after a gap with the rows already on screen kept, and let go once at the end', async () => {
  const l = link((m) => (m === 'chat.follow' ? snapshotOf([], { items: [{ id: 'r1', kind: 'user', text: 'hello' }] }) : {}));
  const store = createThreadStore();
  const v = await transcript(l, store);
  assert.equal(l.count('chat.follow'), 1);
  const first = store.get();
  assert.ok(first);
  await l.relink();
  assert.equal(l.count('chat.follow'), 2, 'read again in place');
  assert.ok(store.get(), 'the rows stay');
  assert.equal(l.count('chat.unfollow'), 0);
  await v.unmount();
  assert.equal(l.count('chat.unfollow'), 1);
});

test('the end of a told outage reads the transcript once, not once more as a gap', async () => {
  const l = link((m) => (m === 'chat.follow' ? snapshotOf() : {}));
  const v = await transcript(l);
  await l.change({ phase: 'offline', relinks: 1 });
  await l.change({ phase: 'online', relinks: 2 });
  assert.equal(l.count('chat.follow'), 2);
  await v.unmount();
});

test('a screen that is offline follows nothing and lets go of nothing', async () => {
  const l = link(() => ({}));
  const v = await transcript(l, createThreadStore(), { offline: true });
  assert.equal(l.calls.length, 0);
  await l.relink();
  await v.unmount();
  assert.equal(l.calls.length, 0);
});

test('why a read failed stays over the rows while the turn goes on live, until a read is answered: both chats', async () => {
  let fails: string | null = null;
  const l = link((m) => {
    if (!m.endsWith('chat.follow')) return {};
    if (fails) throw new Error(fails);
    return snapshotOf([], { chatId: 'c1' });
  });
  const live = (feedSeq: number) =>
    l.emit({ ev: 'items.append', chatId: 'c1', feedSeq, live: true, items: [{ id: `i${feedSeq}`, type: 'agentMessage', text: 'x' }] });
  const store = createThreadStore();
  const page = await transcript(l, store);
  const momo = await mountHook(() => useFollowedChat(l.runtime, true, null));
  const why = () => [page.seen.value.lost, momo.seen.value.error];
  const rows = () => [store.get().value.items.length, momo.seen.value.thread?.items.length];
  await live(1);
  assert.deepEqual(
    [rows(), why()],
    [
      [1, 1],
      [null, null],
    ],
  );
  fails = 'This chat is too large to read';
  await l.relink();
  assert.deepEqual(why(), [fails, fails]);
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  await live(2);
  assert.deepEqual(
    [rows(), why()],
    [
      [2, 2],
      [fails, fails],
    ],
  );
  fails = null;
  await l.relink();
  assert.deepEqual(why(), [null, null]);
});

test('MoMo’s chat is read again after a gap with its thread kept, and unfollowed once on leaving', async () => {
  const l = link((m) => (m === 'momo.chat.follow' ? snapshotOf([], { chatId: 'm1' }) : {}));
  const v = await mountHook(() => useFollowedChat(l.runtime, true, null));
  assert.ok(v.seen.value.thread);
  const before = v.seen.value.thread;
  await l.relink();
  assert.equal(l.count('momo.chat.follow'), 2);
  assert.ok(v.seen.value.thread && before, 'the thread stays through the read');
  assert.equal(l.count('momo.chat.unfollow'), 0);
  await v.unmount();
  assert.equal(l.count('momo.chat.unfollow'), 1);
});

test('MoMo’s thread stays on screen while the computer is away, and is replaced once read again', async () => {
  const l = link((m) => (m === 'momo.chat.follow' ? snapshotOf([], { chatId: 'm1' }) : {}));
  const v = await mountHook((p: { on: boolean }) => useFollowedChat(l.runtime, p.on, null), { on: true });
  assert.ok(v.seen.value.thread);
  await v.render({ on: false });
  assert.ok(v.seen.value.thread, 'the computer went away: what was read is still shown');
  await v.render({ on: true });
  assert.ok(v.seen.value.thread);
  assert.equal(l.count('momo.chat.follow'), 2);
  await v.unmount();
});
