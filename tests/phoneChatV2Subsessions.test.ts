// The chats a chat started, on the rebuilt chat screen (plan R4): listed at the end of the transcript with their state, one that needs you in amber, a tap opening it over its parent; no state is claimed while the computer is away, and classic shows none.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { withOutbox } from './support/phone/outbox-kit';
import { fakeDraft } from './support/phone/drafts';
import { BY_STATE } from './support/phone/home-layout';
import { scripted } from './support/phone/m3';

// variable paths keep React Native's types out of the root program
const base = '../mobile/src';
const { bindChatFlag } = await import(`${base}/ui/chatFlag`);
const { MobileApp } = await import(`${base}/MobileApp`);
const { chatHeader, subsessionsOf } = await import(`${base}/useChatTrail`);
const { ChatRoute } = await import(`${base}/screens/ChatRoute`);
const { ChatLinkContext } = await import(`${base}/chatLinks`);
const { Subsessions } = await import(`${base}/ui/transcript/Subsessions`);

const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  bindChatFlag(() => false);
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
});
async function render(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node));
  await flush();
  await flush();
  return host;
}
const card = (host: HTMLElement) => host.querySelector('[data-testid="subsessions-v2"], [testid="subsessions-v2"]') as HTMLElement | null;
const names = (host: HTMLElement) => [...card(host)!.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'));

const chats = [
  { id: 'p', title: 'Parent' },
  { id: 'a', title: 'Read the logs', parentId: 'p', state: 'waiting' },
  { id: 'b', title: '', parentId: 'p', state: 'running', at: Date.now() },
  { id: 'x', title: 'Other', parentId: 'q' },
];

test("the list's children of a chat are its sub-sessions, and the header, which is the top chat's, does not carry them", () => {
  assert.deepEqual(subsessionsOf(chats, 'p'), [
    { id: 'a', title: 'Read the logs', state: 'Needs you', waiting: true },
    { id: 'b', title: 'Untitled chat', state: 'Running', waiting: false },
  ]);
  assert.deepEqual(subsessionsOf(chats, null), []);
  assert.deepEqual(subsessionsOf(null, 'p'), []);
  assert.equal('subs' in chatHeader(chats, 'p', []), false);
});

const route = (extra: object, open: (id: string) => void) => {
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1, outbox: [] }),
    onEvent: () => () => undefined,
    subscribe: () => () => undefined,
    request: async (method: string) =>
      method === 'chat.follow' ? { rev: 1, feedSeq: 0, session: { cards: [] }, itemsShape: 'items', history: [], items: [] } : {},
  };
  withOutbox(runtime);
  return createElement(
    ChatLinkContext.Provider,
    { value: open },
    createElement(ChatRoute, { runtime, chatId: 'p', pair: 'p', back: () => undefined, drafts: fakeDraft(''), ...extra }),
  );
};

test('the new chat page lists them with their states and a tap opens one; while the computer is away no state is claimed', async () => {
  bindChatFlag(() => true);
  const opened: string[] = [];
  const host = await render(route({ chats }, (id) => opened.push(id)));
  assert.match(card(host)!.textContent!, /Sub-sessions · 2/);
  assert.deepEqual(names(host), ['Read the logs, Needs you', 'Untitled chat, Running']);
  await act(async () => card(host)!.querySelector('button')!.click());
  assert.deepEqual(opened, ['a']);
  const away = await render(route({ chats, offline: true }, () => undefined));
  assert.deepEqual(names(away), ['Read the logs', 'Untitled chat']);
});

test('a chat that started none has no card, classic shows none, and without an opener the rows are off', async () => {
  assert.equal(card(await render(route({ chats }, () => undefined))), null);
  bindChatFlag(() => true);
  assert.equal(card(await render(route({}, () => undefined))), null);
  const alone = await render(createElement(Subsessions, { rows: subsessionsOf(chats, 'p') }));
  assert.equal(card(alone)!.querySelector('button')!.getAttribute('aria-disabled'), 'true');
});

test("each chat of a stack lists its own children, and a covered parent keeps them under its child's screen", async () => {
  bindChatFlag(() => true);
  const online = {
    phase: 'online',
    generation: 1,
    user: { id: 'u' },
    pairs: [{ pairId: 'p', name: 'Mac' }],
    selectedPair: 'p',
    error: null,
  };
  const family = [
    { id: 'p', title: 'Parent', state: 'idle' },
    { id: 'a', title: 'Child', state: 'running', parentId: 'p', at: Date.now() },
    { id: 'g', title: 'Grandchild', state: 'idle', parentId: 'a' },
  ];
  const s = scripted(
    (method: string) =>
      method === 'chats.recent'
        ? { chats: family }
        : method === 'chat.follow'
          ? { rev: 1, feedSeq: 0, session: { cards: [] }, itemsShape: 'items', history: [], items: [] }
          : {},
    online,
  );
  s.runtime.start = async () => undefined;
  (globalThis as any).__phoneKeepStack = true;
  try {
    const host = await render(createElement(MobileApp, { runtime: s.runtime, homeLayout: BY_STATE }));
    const tap = async (start: string) => {
      const button = [...host.querySelectorAll('button')].find((b) => b.getAttribute('aria-label')?.startsWith(start)) as HTMLElement;
      await act(async () => button.click());
      await flush();
      await flush();
    };
    const cards = () => [...host.querySelectorAll('[data-testid="subsessions-v2"], [testid="subsessions-v2"]')].map((c) => c.textContent!);
    await tap('Open chat Parent');
    await tap('Child, ');
    assert.equal(cards().length, 2);
    assert.match(cards()[0], /Child/);
    assert.match(cards()[1], /Grandchild/);
  } finally {
    (globalThis as any).__phoneKeepStack = false;
  }
});

test('a list kept from before the connection came back claims no state until it has been read again', async () => {
  bindChatFlag(() => true);
  const host = await render(route({ chats, fresh: false }, () => undefined));
  assert.deepEqual(names(host), ['Read the logs', 'Untitled chat']);
});

test('a running sub-session that has gone quiet says so on the next draw, with the same list', async () => {
  bindChatFlag(() => true);
  const now = Date.now;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const draw = async () => {
    await act(async () => root.render(route({ chats }, () => undefined)));
    await flush();
  };
  await draw();
  assert.equal(names(host)[1], 'Untitled chat, Running');
  Date.now = () => now() + 60 * 60_000;
  try {
    await draw();
    assert.equal(names(host)[1], 'Untitled chat, No recent update');
  } finally {
    Date.now = now;
  }
});
