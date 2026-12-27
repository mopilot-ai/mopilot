// The phone's relay liveness below the runtime: a token-free ping (an error answer is still an answer), any message heard on the socket, and the Host sessions that end when their lane is lost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPhoneRelay } from '../shared/remote/phoneRelay.mjs';
import { pingRelay } from '../mobile/src/relayTransport.ts';
import { createDirectHosts } from '../mobile/src/remote/directHosts.ts';
import { createNodePrimitives } from '../shared/remote/nodePrimitives.mjs';
import { rig } from './support/phone/host-rig.ts';
/** Lets pending promises settle without the timers the test has taken over. */
const turns = async (n = 5) => {
  for (let i = 0; i < n; i++) await new Promise((resolve) => setImmediate(resolve));
};

test('pingRelay: an answer or the relay’s own error is alive; a socket that is gone or silent is not', async () => {
  const sent: object[] = [];
  await pingRelay(async (m) => void sent.push(m));
  assert.deepEqual(sent, [{ t: 'ping' }]);
  await pingRelay(() => Promise.reject(new Error('relay: bad_message'))); // a relay that predates ping
  await assert.rejects(
    pingRelay(() => Promise.reject(new Error('relay disconnected'))),
    /relay disconnected/,
  );
  await assert.rejects(
    pingRelay(() => Promise.reject('gone')),
    /gone/,
  );
  // an answer that is late says nothing either way: the link has its own deadline
  const late = Symbol('late');
  assert.equal(await Promise.race([pingRelay(() => Promise.reject(new Error('request timed out'))), Promise.resolve(late)]), late);
});

test('the relay socket reports every message it hears, and nothing it cannot read', async () => {
  let heard = 0;
  let ws: any;
  const relay = createPhoneRelay({
    open: () => (ws = { send() {}, close() {} }),
    onFrame: () => {},
    onEvent: () => {},
    onClose: () => {},
    onHeard: () => void heard++,
  });
  const connecting = relay.connect('wss://relay.example/v1/ws', 't');
  ws.onmessage({ data: 'not json' });
  assert.equal(heard, 0);
  ws.onmessage({ data: JSON.stringify({ t: 'hello' }) });
  await connecting;
  ws.onmessage({ data: JSON.stringify({ t: 'event', ev: 'peer' }) });
  ws.onmessage({ data: JSON.stringify({ t: 'ok', rid: 'nobody' }) });
  assert.equal(heard, 3);
  // a relay built without the callback still works
  const plain = createPhoneRelay({ open: () => (ws = { send() {}, close() {} }), onFrame: () => {}, onEvent: () => {}, onClose: () => {} });
  const again = plain.connect('wss://relay.example/v1/ws', 't');
  ws.onmessage({ data: JSON.stringify({ t: 'hello' }) });
  await again;
});

test('a lane lost ends every open session with the reason, so what followed through it is read again', async () => {
  const r = rig();
  await r.phones.load();
  await r.settle(r.phones.refresh('ssh:box'));
  assert.equal(r.phones.supportsCards('ssh:box'), true);
  r.phones.laneLost('The relay connection was lost.');
  assert.equal(r.phones.supportsCards('ssh:box'), false);
});

test('a Host request in flight when the lane is retired fails as unreachable, and the same key reaches the Host once on the next session', async () => {
  let held = true;
  const r = rig({ answer: () => (held ? 'silent' : { result: { ok: true } }) });
  await r.phones.load();
  const session = await r.settle(r.phones.session('ssh:box'));
  const params = { chatId: 'c1', epoch: 2, requestId: 'r1', optionId: 'a', key: 'phone-k1' };
  const inFlight = session.request('chat.answer', params).then(
    () => null,
    (error: any) => error,
  );
  await r.settle(new Promise((resolve) => setTimeout(resolve, 20))); // the Host has the request and does not answer
  assert.equal(r.seen.filter((m) => m.method === 'chat.answer').length, 1);
  r.phones.laneLost('The relay connection was lost.');
  const error = await inFlight;
  assert.equal(error.code, 'unreachable', 'a lost path the outbox reads as the connection closing, and sends again under its key');
  held = false;
  const next = await r.settle(r.phones.session('ssh:box'));
  assert.deepEqual(await r.settle(next.request('chat.answer', params)), { ok: true });
  const keys = r.seen.filter((m) => m.method === 'chat.answer').map((m) => m.params.key);
  assert.deepEqual(keys, ['phone-k1', 'phone-k1'], 'the retry carries the first send’s key, which the Host answers once');
});

test('a Host lane retired while its token was being fetched opens no socket afterwards', async () => {
  let give!: (token: string) => void;
  let opened = 0;
  const direct = createDirectHosts({
    prim: createNodePrimitives(),
    vault: {} as any,
    relayUrl: 'wss://r/v1/ws',
    auth: { relayToken: () => new Promise<string>((resolve) => (give = resolve)), relayExpiresAt: () => 0 },
    open: () => (opened++, { send() {}, close() {} }),
    request: async () => ({}),
    deviceName: () => 'Phone',
  });
  const setting = direct.phones.setUp('m1');
  await turns();
  direct.phones.background('The relay connection was lost.');
  give('tok');
  await turns();
  assert.equal(opened, 0);
  await setting;
  assert.equal(direct.phones.setupState('m1'), 'failed', 'the setup waiting for the lane fails rather than hangs');
});
