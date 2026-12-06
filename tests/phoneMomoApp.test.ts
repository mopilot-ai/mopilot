// MoMo inside the phone app: invited accounts get the home entry, the tab survives the Mac going away and closes on sign-out.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush, click } from './support/phone/component-kit';
import { fakeCache, hello, momoRuntime, snapshotOf } from './support/phone/momo-kit';
import { waitFor } from './support/waitFor.ts';
import { crypto, sealedStore } from './support/phone/phoneHomeRig.ts';

mock.module('../mobile/src/platform/momoPhoneHome.ts', {
  namedExports: {
    openPhoneHomeSealed: async () => ({ store: sealedStore(), crypto, newId: () => 'phone-test-id' }),
    forgetPhoneHome: async () => {},
  },
});
const appPath = '../mobile/src/MobileApp';
const { MobileApp } = await import(appPath);

const handlers = (allowed: boolean) => ({
  'chats.recent': () => ({ chats: [] }),
  'machine.hello': () => hello(allowed),
  'momo.brain.get': () => ({ brain: { harness: 'claude', model: 'm', modelLabel: 'Sage brain' } }),
  'momo.routines.list': () => ({ proposals: [], routines: [] }),
  'momo.chat.follow': () => snapshotOf(),
  'momo.chat.unfollow': () => ({}),
});
async function mount(m: ReturnType<typeof momoRuntime>, momo?: { cache: Promise<any> }, push?: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(MobileApp, { runtime: m.runtime, momo, push })));
  // the list asks the Mac for its machines as well, so MoMo's own answer lands a turn later
  await flush();
  await flush();
  return {
    host,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test('without the MoMo wiring or for an uninvited account the home screen has no MoMo', async () => {
  const plain = momoRuntime(handlers(true));
  const a = await mount(plain);
  assert.doesNotMatch(a.host.textContent!, /Open MoMo/);
  assert.equal(plain.calls.filter(([m]) => m.startsWith('momo.')).length, 0, 'nothing of MoMo is asked without its wiring');
  await a.done();
  const uninvited = momoRuntime(handlers(false));
  const b = await mount(uninvited, { cache: Promise.resolve(null) });
  assert.doesNotMatch(b.host.textContent!, /MoMo/);
  await b.done();
});

test('an invited account opens MoMo from home, keeps it while the Mac is away, and loses it on sign-out', async () => {
  const m = momoRuntime(handlers(true));
  const view = await mount(m, { cache: Promise.resolve(fakeCache()) });
  await click('MoMo');
  const composer = () => document.querySelector('input[placeholder="Ask MoMo anything"]');
  assert.ok(composer(), 'MoMo is open');
  assert.equal(m.count('momo.chat.follow'), 1);
  m.set({ phase: 'offline', selectedPair: null, generation: 2 });
  await flush();
  assert.match(view.host.textContent!, /Your Mac is asleep or offline/);
  await click('Back');
  assert.equal(composer(), null);
  m.set({ phase: 'signedOut', user: null, generation: 3 });
  await flush();
  assert.equal(composer(), null);
  await view.done();
});

test('a direct MoMo home stays open when a previously unselected desktop reconnects', async () => {
  const m = momoRuntime(
    { ...handlers(false), 'machine.hello': () => ({ v: 1, capabilities: {} }) },
    { phase: 'ready', selectedPair: null, pairs: [] },
  );
  const host = { machineId: 'mini', hostKey: 'direct-home', pairId: 'host-pair', name: 'Direct mini', standalone: true };
  const stamped = { homeId: host.hostKey, leaseEpoch: 1, name: host.name, state: 'running' };
  m.runtime.features = async () => ['phone', 'momo'];
  m.runtime.direct = {
    subscribe: () => () => {},
    cards: { list: () => [], waiting: () => false },
    phones: {
      records: () => [host],
      load: async () => {},
      watch: () => () => {},
      macSays: () => {},
      hostKeyOf: () => host.hostKey,
      reachable: () => true,
      agents: () => [{ id: 'claude', label: 'Claude Code', state: 'ready' }],
      session: async () => ({
        request: async (method: string) => {
          if (method === 'host.momoHomeLook') return { ...stamped, holds: 'home', grantLive: true };
          if (method === 'host.momoGrant') return { granted: true };
          if (method === 'host.momoStatus') return { home: stamped };
          if (method === 'host.momoRows') return { rows: [], next: 0 };
          return {};
        },
      }),
    },
  };
  const listeners = new Set<() => void>();
  let ui = { step: 'granted', busy: false, target: null as any };
  let consumed = 0;
  const push = {
    ui: () => ui,
    subscribe: (fn: () => void) => (listeners.add(fn), () => listeners.delete(fn)),
    start: async () => {},
    stop: () => {},
    consumeTarget: () => {
      consumed++;
      ui = { ...ui, target: null };
    },
    setOpenChat: () => {},
  };
  const tap = (pairId: string) =>
    act(async () => {
      ui = { ...ui, target: { pairId, momo: { homeId: host.hostKey } } };
      listeners.forEach((fn) => fn());
    });
  const view = await mount(m, { cache: Promise.resolve(null) }, push);
  const directHome = () => view.host.querySelector('button[aria-label^="MoMo · Direct mini."]');
  try {
    assert.doesNotMatch(view.host.textContent!, /Add a computer/);
    await click('MoMo');
    await waitFor(() => !!directHome(), 'the standalone MoMo home', { step: flush }).catch(() => {
      assert.ok(directHome(), `the direct home is visible: ${view.host.textContent}`);
    });
    await act(async () => m.set({ phase: 'online', selectedPair: 'p', pairs: [{ pairId: 'p', macId: 'm' }], generation: 2 }));
    await flush();
    assert.ok(directHome(), 'the returned desktop does not close or replace the direct MoMo screen');
    await click('Back');
    await act(async () => m.set({ phase: 'ready', selectedPair: null, pairs: [], generation: 3 }));
    await tap('retired-pair');
    assert.equal(directHome(), null);
    assert.equal(consumed, 0, 'a retired phone enrollment must not open the active home');
    await tap(host.pairId);
    await waitFor(() => directHome(), 'the direct home named by the accepted notification', { step: flush });
    assert.equal(consumed, 1);
    assert.equal(m.count('momo.chat.follow'), 0, 'no MoMo follow is routed to the desktop');
  } finally {
    await view.done();
  }
});

test('the MoMo draft survives leaving and reopening MoMo', async () => {
  const m = momoRuntime({ ...handlers(true), 'momo.chat.send': () => ({}) });
  const view = await mount(m, { cache: Promise.resolve(null) });
  await click('MoMo');
  const field = () => document.querySelector('input[placeholder="Ask MoMo anything"]') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), 'half typed');
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('Back');
  await click('MoMo');
  assert.equal(field().value, 'half typed');
  await click('Send');
  assert.equal(field().value, '');
  await view.done();
});

test('signing out clears the saved memory copy, and works with no MoMo wiring', async () => {
  const cache = fakeCache();
  await cache.save('s', { facts: [{ id: '1', text: 'private' }], docs: null });
  const m = momoRuntime({ ...handlers(true), signOut: undefined as any });
  let signedOut = 0;
  m.runtime.signOut = async () => void signedOut++;
  const view = await mount(m, { cache: Promise.resolve(cache) });
  await click('Settings');
  await click('Sign out');
  await click('Confirm sign out');
  assert.equal(signedOut, 1);
  assert.equal(cache.raw(), null);
  await view.done();

  const none = momoRuntime(handlers(true));
  none.runtime.signOut = async () => void signedOut++;
  const bare = await mount(none);
  await click('Settings');
  await click('Sign out');
  await click('Confirm sign out');
  assert.equal(signedOut, 2);
  await bare.done();

  const unopened = momoRuntime(handlers(true));
  unopened.runtime.signOut = async () => void signedOut++;
  const noStore = await mount(unopened, { cache: Promise.resolve(null) });
  await click('Settings');
  await click('Sign out');
  await click('Confirm sign out');
  assert.equal(signedOut, 3);
  await noStore.done();
});
