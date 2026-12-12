// The phone's relay liveness below the runtime: a token-free ping (an error answer is still an answer), any message heard on the socket, and the Host lane that retires a socket that stopped answering so its sessions end and the next use reconnects.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createPhoneRelay } from '../shared/remote/phoneRelay.mjs';
import { pingRelay, QUIET_MS, ANSWER_MS } from '../mobile/src/relayLiveness.ts';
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

test('the Host lane: a quiet socket is pinged, an answered one stays, and one that stays silent is retired with its sessions', async () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
  try {
    const sockets: any[] = [];
    const sent: any[] = [];
    const direct = createDirectHosts({
      prim: createNodePrimitives(),
      vault: {} as any,
      relayUrl: 'wss://r/v1/ws',
      auth: { relayToken: async () => 'tok' },
      open: () => {
        const ws: any = { send: (t: string) => sent.push(JSON.parse(t)), close: () => void (ws.closed = true) };
        sockets.push(ws);
        return ws;
      },
      request: async () => ({}),
      deviceName: () => 'Phone',
    });
    let lost = 0;
    const background = direct.phones.background;
    direct.phones.background = (why?: string) => (assert.equal(why, 'The relay connection was lost.'), lost++, background(why));
    direct.checkLane(); // no lane yet: nothing to ask
    void direct.phones.setUp('m1').catch(() => undefined); // makes the lane and connects it
    await turns();
    const lane = direct.lane()!;
    lane.check(); // nothing is watched yet
    direct.checkLane(); // the network-change entry reaches the same lane
    sockets[0].onmessage({ data: JSON.stringify({ t: 'hello' }) });
    await turns();
    assert.equal(lane.connected(), true);
    // quiet for QUIET_MS: asked; the answer keeps the lane
    mock.timers.tick(QUIET_MS);
    const ping = sent.find((m) => m.t === 'ping');
    assert.ok(ping, 'the lane is asked');
    sockets[0].onmessage({ data: JSON.stringify({ t: 'ok', rid: ping.rid }) });
    await turns();
    assert.equal(lost, 0);
    assert.equal(lane.connected(), true);
    // a network change asks at once, and silence for ANSWER_MS retires the socket
    lane.check();
    mock.timers.tick(ANSWER_MS);
    await turns();
    assert.equal(lost, 1);
    assert.equal(sockets[0].closed, true);
    assert.equal(lane.connected(), false);
    // the relay closing the lane by itself ends its sessions too
    void direct.phones.setUp('m1').catch(() => undefined);
    await turns();
    const second = direct.lane()!;
    sockets[1].onmessage({ data: JSON.stringify({ t: 'hello' }) });
    await turns();
    assert.equal(second.connected(), true);
    sockets[1].onclose({ code: 1006 });
    assert.equal(lost, 2);
    // and a lane closed on purpose stops asking
    mock.timers.tick(QUIET_MS * 3);
    assert.equal(sent.filter((m) => m.t === 'ping').length, 2);
  } finally {
    mock.timers.reset();
  }
});

test('a lane lost ends every open session with the reason, so what followed through it is read again', async () => {
  const r = rig();
  await r.phones.load();
  await r.settle(r.phones.refresh('ssh:box'));
  assert.equal(r.phones.supportsCards('ssh:box'), true);
  r.phones.background('The relay connection was lost.');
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
  r.phones.background('The relay connection was lost.');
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
    auth: { relayToken: () => new Promise<string>((resolve) => (give = resolve)) },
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
