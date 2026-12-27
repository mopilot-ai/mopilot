// The relay's refusals on the phone below the runtime: the socket that reports them, which of them pass by themselves, and the home page that says what is true instead of "Your computer is offline".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPhoneRelay } from '../shared/remote/phoneRelay.mjs';
import { REFUSAL_TEXT, RelayRefused } from '../shared/remote/relayRefusal.mjs';
import { isPassingRefusal, isTransient } from '../mobile/src/linkErrors.ts';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';
import { mock } from 'node:test';
import { createRequire } from 'node:module';
// the native network module is not here; the app's lifecycle adapter only listens to it
mock.module(createRequire(new URL('../mobile/package.json', import.meta.url)).resolve('@react-native-community/netinfo'), {
  defaultExport: { configure: () => {}, addEventListener: () => () => {} },
});
const appPath = '../mobile/src/MobileApp';
const { MobileApp } = await import(appPath);

function socketRig() {
  const sockets: any[] = [];
  const closes: unknown[] = [];
  const relay = createPhoneRelay({
    open: () => {
      const ws: any = { send() {}, close() {} };
      sockets.push(ws);
      return ws;
    },
    onFrame: () => {},
    onEvent: () => {},
    onClose: (refusal) => closes.push(refusal),
  });
  return { relay, sockets, closes };
}

test('a socket the relay closes with a refusal before its hello fails the connect with that refusal; any other close is a lost connection', async () => {
  for (const [code, refusal] of [
    [4503, 'capacity'],
    [4429, 'account_limit'],
    [4423, 'disabled'],
  ] as const) {
    const { relay, sockets, closes } = socketRig();
    const connecting = relay.connect('wss://relay.example/v1/ws', 't');
    sockets[0].onclose({ code });
    await assert.rejects(
      connecting,
      (e: unknown) => e instanceof RelayRefused && e.refusal === refusal && e.message === REFUSAL_TEXT[refusal],
    );
    assert.deepEqual(closes, [refusal]);
  }
  for (const event of [{ code: 1006 }, {}, undefined]) {
    const { relay, sockets, closes } = socketRig();
    const connecting = relay.connect('wss://relay.example/v1/ws', 't');
    sockets[0].onclose(event);
    await assert.rejects(connecting, /^Error: relay connection closed$/);
    assert.deepEqual(closes, [null]);
  }
});

test('an open socket closed with a refusal tells the runtime which', async () => {
  const { relay, sockets, closes } = socketRig();
  const connecting = relay.connect('wss://relay.example/v1/ws', 't');
  sockets[0].onmessage({ data: JSON.stringify({ t: 'hello' }) });
  await connecting;
  sockets[0].onclose({ code: 4423 });
  assert.deepEqual(closes, ['disabled']);
  assert.equal(relay.connected(), false);
});

test('a full relay and an account at its device limit pass by themselves; an account switched off does not', () => {
  assert.equal(isTransient(new RelayRefused('capacity')), true);
  assert.equal(isTransient(new RelayRefused('account_limit')), true);
  assert.equal(isTransient(new RelayRefused('disabled')), false);
  assert.deepEqual([new RelayRefused('capacity'), new RelayRefused('disabled'), new Error('x'), null].map(isPassingRefusal), [
    true,
    false,
    false,
    false,
  ]);
});

test('the home page says the relay is at capacity instead of waiting for the computer, and goes back to that line when the reason is gone', async () => {
  const listeners = new Set<() => void>();
  const s = scripted(() => undefined, {
    phase: 'offline',
    generation: 1,
    user: { id: 'u' },
    pairs: [{ pairId: 'p1', macId: 'm1', name: 'Studio Mac' }],
    selectedPair: null,
    safetyNumber: null,
    pendingPair: false,
    error: REFUSAL_TEXT.capacity,
    refusal: 'capacity',
    presence: {},
  });
  s.runtime.start = async () => {};
  s.runtime.subscribe = (f: () => void) => (listeners.add(f), () => listeners.delete(f));
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(MobileApp, { runtime: s.runtime })));
  await flush();
  assert.match(host.textContent!, /Mobile Remote is at capacity\. Try again shortly\./);
  assert.doesNotMatch(host.textContent!, /connected again/);
  s.state.snap = { ...s.state.snap, error: 'Relay disconnected', refusal: null };
  await act(async () => listeners.forEach((f) => f()));
  await flush();
  assert.doesNotMatch(host.textContent!, /at capacity/);
  assert.match(host.textContent!, /Your chats show here once your computer is connected again\./);
  await act(async () => root.unmount());
  host.remove();
});

test('an account at its pair cap reads why it could not pair, not a protocol word', async () => {
  const { pairFailure } = await import('../mobile/src/pairingLog.ts');
  const { relay, sockets } = socketRig();
  const connecting = relay.connect('wss://relay.example/v1/ws', 't');
  const sent: any[] = [];
  sockets[0].send = (text: string) => sent.push(JSON.parse(text));
  sockets[0].onmessage({ data: JSON.stringify({ t: 'hello' }) });
  await connecting;
  const joining = relay.join('p_12345678');
  sockets[0].onmessage({ data: JSON.stringify({ t: 'error', code: 'pair_limit', rid: sent[0].rid }) });
  const error = await joining.catch((e: Error) => e);
  assert.equal((error as Error).message, 'relay: pair_limit');
  assert.equal(pairFailure(error), 'This account has too many connected computers. Remove one in Settings, then scan a new code.');
});
