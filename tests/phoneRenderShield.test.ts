// Render shielding (#6332 P6): a publish that changes nothing the open chat or a list row shows draws neither (the Mac link keeps its identity, the root skips an unchanged snapshot, the chat screen and the rows are memoized), and the list's in-flight flags are held outside the root.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, click, createElement, createRoot, flush } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';

const MobileAppPath = '../mobile/src/MobileApp';
const perfLogPath = '../mobile/src/perfLog';
const threadCachePath = '../mobile/src/presentation/threadCache';
const outboxViewPath = '../mobile/src/outboxView';
const listStatusPath = '../mobile/src/listStatus';
const macLinkPath = '../mobile/src/macLink';
const { MobileApp } = await import(MobileAppPath);
const { perf } = await import(perfLogPath);
const { forgetRows } = await import(threadCachePath);
const { sameValue, sameBesidesOutbox } = await import(outboxViewPath);
const { createListStatus } = await import(listStatusPath);
const { macLink } = await import(macLinkPath);

afterEach(() => {
  perf.end();
  document.body.replaceChildren();
  (globalThis as any).__phoneKeepStack = false;
});

const online = {
  phase: 'online',
  generation: 1,
  user: { id: 'u' },
  pairs: [{ pairId: 'p', macId: 'm', name: 'Mac' }],
  selectedPair: 'p',
  safetyNumber: null,
  pendingPair: false,
  error: null,
  presence: {},
  reconnect: null,
  outbox: [],
};
const wait = (ms = 30) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

async function mount() {
  forgetRows();
  (globalThis as any).__phoneKeepStack = true;
  const s = scripted(
    (m) =>
      m === 'chats.recent'
        ? {
            chats: [
              { id: 'c1', title: 'Build' },
              { id: 'c2', title: 'Deploy' },
            ],
          }
        : m === 'chat.follow'
          ? { rev: 1, feedSeq: 0, session: { turn: 'idle', cards: [] }, itemsShape: 'rows', items: [{ role: 'user', text: 'hi' }] }
          : undefined,
    online,
  );
  s.runtime.start = async () => {};
  const listeners = new Set<() => void>();
  s.runtime.subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
  const publish = (patch: Record<string, unknown>) =>
    act(async () => ((s.state.snap = { ...s.state.snap, ...patch }), listeners.forEach((fn) => fn())));
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(MobileApp, { runtime: s.runtime })));
  await flush();
  return { host, root, publish };
}

test('A: a publish that says nothing new draws neither the root, the open chat nor the rows', async () => {
  const { root, publish } = await mount();
  await click('Open chat Build');
  for (let i = 0; i < 4; i += 1) await wait();
  perf.start();
  await publish({});
  await publish({ presence: {} });
  await wait();
  const { renders } = perf.report();
  assert.equal(renders.App ?? 0, 0, 'the root');
  assert.equal(renders.ChatRoute ?? 0, 0, 'the open chat route');
  assert.equal(renders.Thread ?? 0, 0, 'the open chat');
  assert.equal(renders.ChatRow ?? 0, 0, 'the rows under it');
  await act(async () => root.unmount());
});

test('B: a publish that changes the phase draws the root but not the open chat route or an unchanged row', async () => {
  const { root, publish } = await mount();
  await click('Open chat Build');
  for (let i = 0; i < 4; i += 1) await wait();
  perf.start();
  await publish({ presence: { p: { sleeping: false, at: 1 } } });
  await wait();
  const { renders } = perf.report();
  assert.ok((renders.App ?? 0) >= 1, 'a changed presence reaches the root');
  assert.equal(renders.ChatRoute ?? 0, 0, 'the open chat route keeps its props');
  assert.equal(renders.ChatRow ?? 0, 0, 'the rows keep their link');
  await act(async () => root.unmount());
});

test('C: the words of the connection line change without drawing a row', async () => {
  const { root, publish } = await mount();
  await click('Open chat Build');
  for (let i = 0; i < 4; i += 1) await wait();
  const says = (kind: string | null, text = '') => ({ calm: { line: kind && { kind, text }, chip: null, announce: null } });
  await publish(says(null));
  await wait();
  perf.start();
  await publish(says('updating', 'Updating…'));
  await wait();
  assert.match(document.body.textContent!, /Updating…/, 'the title says it');
  await publish(says(null));
  await wait();
  assert.equal(perf.report().renders.ChatRow ?? 0, 0, 'a line that comes and goes');
  perf.end();
  await publish({ phase: 'offline', ...says('reconnecting', 'Reconnecting…') });
  await wait();
  perf.start();
  await publish(says('stillTrying', 'Still trying to reach MoPilot…'));
  await wait();
  assert.equal(perf.report().renders.ChatRow ?? 0, 0, 'one outage, other words');
  await act(async () => root.unmount());
});

test('I: structural compare, the Mac link and the list flags', () => {
  assert.equal(sameValue({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }), true);
  assert.equal(sameValue({ a: [1] }, { a: [1, 2] }), false);
  assert.equal(sameValue({ a: 1 }, { b: 1 }), false);
  assert.equal(sameValue([1], { 0: 1 }), false);
  assert.equal(sameValue(null, {}), false);
  assert.equal(sameBesidesOutbox({ ...online, outbox: [] } as any, { ...online, outbox: [{ id: 'x' }] } as any), true);
  assert.deepEqual([macLink(online as any).name, macLink(online as any).line], ['Mac', null]);
  const status = createListStatus();
  let told = 0;
  const off = status.subscribe(() => (told += 1));
  status.set({ reading: true });
  status.set({ reading: true });
  status.set({ loading: true });
  assert.deepEqual(status.get(), { reading: true, loading: true });
  assert.equal(told, 2, 'a flag set to what it was tells nobody');
  off();
  status.set({ reading: false });
  assert.equal(told, 2);
});
