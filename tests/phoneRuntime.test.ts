// Phone runtime: one relay connection for the account, the chosen computer on it, requests and sign-in, and what the screens are told when the socket or the computer goes away and returns.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ID, rig, TEST_RELAY } from './support/phone/runtime-rig.ts';

const S = rig.state;
const outcome = (promise: Promise<unknown>) =>
  promise.then(
    (value) => ({ value }),
    (error: Error) => ({ error: error.message }),
  );

test('routes inactive pair frames and disconnect rejects the current pending request', async () => {
  rig.reset();
  const runtime = await rig.online();
  assert.equal(S.sockets, 1, 'one socket for the account');
  assert.deepEqual(S.sessionsAtDial, [2], 'every pair has its channel before the socket opens');
  assert.equal(!!runtime.direct, true); // the phone's own paths exist once the vault is open
  assert.throws(() => runtime.send('c', '', ['img'], [], undefined, ['file:///a.png']), /Update MoPilot.*attachment is kept/);
  rig.frame({ pair: 'p_second', ctr: 1 });
  await rig.settle();
  assert.equal(rig.session('p_second').received.length, 1);
  const before = runtime.snapshot().generation;
  const pending = runtime.request('chat.list', {});
  runtime.disconnect();
  await assert.rejects(pending, /closed/);
  assert.ok(runtime.snapshot().generation > before);
});

test('a late reply from a retired session cannot settle a replacement request', async () => {
  rig.reset();
  const runtime = await rig.online();
  const old = rig.session('p_first');
  const earlier = runtime.request('chat.list', {});
  runtime.disconnect();
  await assert.rejects(earlier, /closed/);
  await runtime.connect('p_first');
  const replacement = rig.session('p_first');
  assert.notEqual(replacement, old);
  const pending = runtime.request('chat.list', {});
  old.options.onMessage({ kind: 'reply', inReplyTo: ID, ok: true, result: 'stale' });
  replacement.options.onMessage({ kind: 'reply', inReplyTo: ID, ok: true, result: 'fresh' });
  assert.equal(await pending, 'fresh');
  runtime.disconnect();
});

test('start coalesces and sign-out invalidates a pending storage open', async () => {
  rig.reset();
  let release!: (value: any) => void;
  S.openStorage = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const runtime = rig.create();
  const first = runtime.start();
  assert.equal(runtime.start(), first);
  const out = runtime.signOut();
  release({});
  await Promise.all([first, out]);
  assert.equal(runtime.snapshot().phase, 'signedOut');
  assert.equal(runtime.snapshot().user, null);
});

test('request captures parameters and rejects a duplicate request identifier', async () => {
  rig.reset();
  const runtime = await rig.online();
  const params = { nested: { text: 'before' } };
  const first = runtime.request('chat.send', params);
  params.nested.text = 'after';
  assert.equal(rig.sent()[0].params.nested.text, 'before');
  await assert.rejects(runtime.request('chat.send', {}), /collision/);
  runtime.disconnect();
  await assert.rejects(first, /closed/);
});

test('the relay token is renewed on the open socket without a new one, and renewing stops with the connection', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const shown = runtime.snapshot();
  await time.advance(601_000, 1000);
  assert.equal(S.refreshes, 1);
  assert.equal(S.authenticated, 1);
  assert.equal(S.sockets, 1);
  assert.deepEqual([runtime.snapshot().phase, runtime.snapshot().generation], ['online', shown.generation]);
  runtime.disconnect();
  await time.advance(601_000, 1000);
  assert.equal(S.refreshes, 1);
  assert.equal(S.authenticated, 1);
  assert.equal(S.sockets, 1);
});

test('a token that cannot be renewed because the network fails is tried again in place and nothing on screen changes', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const shown = runtime.snapshot();
  S.failRefresh = true;
  S.refreshError = new TypeError('Network request failed');
  await time.advance(601_000, 1000);
  await time.advance(10_000, 1000);
  assert.ok(S.refreshes >= 3, `renewal was tried again (${S.refreshes})`);
  assert.equal(S.sockets, 1);
  const now = runtime.snapshot();
  assert.deepEqual([now.phase, now.error ?? null, now.reconnect ?? null, now.generation], ['online', null, null, shown.generation]);
  S.failRefresh = false;
  await time.advance(10_000, 1000);
  assert.equal(S.authenticated, 1, 'and renewed once the network is back');
  assert.equal(S.sockets, 1);
});

test('a token that stays unrenewed until it ends is replaced by a new socket and the screens only read again', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const shown = runtime.snapshot();
  S.failRefresh = true;
  S.refreshError = new TypeError('Network request failed');
  await time.advance(1_000_000, 1000);
  assert.equal(S.sockets, 2);
  assert.deepEqual(S.drops.at(-1)?.code, 4003);
  const now = runtime.snapshot();
  assert.deepEqual([now.phase, now.generation, now.selectedPair], ['online', shown.generation, 'p_first']);
  assert.equal(now.relinks, (shown.relinks ?? 0) + 1);
  runtime.disconnect();
});

test('a token the account service refuses ends the connection with its words', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  S.failRefresh = true;
  S.refreshError = new Error('sign in required');
  await time.advance(601_000, 1000);
  assert.equal(runtime.snapshot().phase, 'error');
  assert.match(runtime.snapshot().error ?? '', /sign in/i);
});

test('an unknown pair is refused at once and a computer the relay lists as away is waited for on the open socket', async () => {
  rig.reset();
  rig.listing({ p_first: 'gone' });
  const runtime = await rig.ready();
  await assert.rejects(runtime.connect('missing'), /Unknown pair/);
  assert.equal(runtime.snapshot().phase, 'ready');
  assert.equal(runtime.snapshot().selectedPair, null);
  assert.equal(S.sockets, 0);
  await assert.rejects(runtime.connect('p_first'), /offline/);
  // an unreachable computer is waited for, not a failure of the account or the pair
  assert.equal(runtime.snapshot().phase, 'offline');
  assert.equal(runtime.snapshot().selectedPair, 'p_first');
  assert.equal(runtime.snapshot().reconnect?.pairId, 'p_first');
  rig.presence('p_first', 'online');
  assert.deepEqual([runtime.snapshot().phase, runtime.snapshot().reconnect], ['online', null]);
  assert.equal(S.sockets, 1, 'its return needs no new socket');
  runtime.disconnect();
});

test('reply failure and request timeout are visible', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const failed = runtime.request('chat.send', {});
  rig.error('denied');
  await assert.rejects(failed, /denied/);
  const expired = outcome(runtime.request('chat.send', {}));
  await time.advance(29_000, 1000);
  assert.equal(runtime.snapshot().phase, 'online');
  await time.advance(2000, 1000);
  assert.deepEqual(await expired, { error: 'Request timed out' });
  assert.equal(S.sockets, 1, 'a computer that does not answer is not a lost socket');
  runtime.disconnect();
});

test('an unknown incoming pair is ignored, and a computer told away for 3 s fails what waits for it', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  rig.frame({ pair: 'unknown', ctr: 1 });
  await rig.settle();
  assert.equal(runtime.snapshot().phase, 'online');
  rig.presence('p_first', 'gone');
  const waiting = outcome(runtime.request('chat.list', {}));
  await time.advance(2900);
  assert.equal(runtime.snapshot().phase, 'online', 'a gap under 3 s is not shown');
  assert.equal(runtime.snapshot().calm?.chip ?? null, null);
  await time.advance(200);
  assert.equal(runtime.snapshot().phase, 'offline');
  assert.equal(runtime.snapshot().calm?.chip?.kind, 'macOffline');
  assert.deepEqual(await waiting, { error: 'Connect to a computer first' });
  assert.equal(S.sockets, 1);
  runtime.disconnect();
});

test('a computer that falls asleep is shown at once', async () => {
  rig.reset();
  const runtime = await rig.online();
  rig.presence('p_first', 'sleeping');
  assert.equal(runtime.snapshot().phase, 'offline');
  assert.equal(runtime.snapshot().calm?.chip?.kind, 'asleep');
  rig.presence('p_first', 'online');
  assert.equal(runtime.snapshot().phase, 'online');
  runtime.disconnect();
});

test('a relay the phone loses for 3 s is shown, and its return brings the same computer back with no new generation', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const shown = runtime.snapshot();
  rig.close(1006);
  S.dial = 'fail';
  await time.advance(2900);
  assert.equal(runtime.snapshot().phase, 'online', 'nothing is shown inside 3 s');
  assert.equal(runtime.snapshot().calm?.line ?? null, null);
  await time.advance(300);
  assert.equal(runtime.snapshot().phase, 'offline');
  assert.equal(runtime.snapshot().calm?.line?.kind, 'reconnecting');
  S.dial = 'open';
  await time.advance(8000);
  const now = runtime.snapshot();
  assert.deepEqual([now.phase, now.generation, now.selectedPair, now.error ?? null], ['online', shown.generation, 'p_first', null]);
  runtime.disconnect();
});

test('a socket the relay closes and a change of network are redialled without anything changing on screen', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const shown = runtime.snapshot();
  await time.advance(2000);
  rig.close(1012);
  await time.advance(2500);
  assert.equal(S.sockets, 2);
  let now = runtime.snapshot();
  assert.deepEqual([now.phase, now.generation, now.selectedPair], ['online', shown.generation, 'p_first']);
  assert.equal(now.relinks, (shown.relinks ?? 0) + 1, 'the screens read again in place');
  await time.advance(2000);
  rig.network('cellular');
  await time.advance(500);
  assert.equal(S.sockets, 3);
  assert.equal(S.drops.at(-1)?.code, 4001);
  now = runtime.snapshot();
  assert.deepEqual([now.phase, now.generation, now.calm?.line ?? null], ['online', shown.generation, null]);
  assert.equal(now.relinks, (shown.relinks ?? 0) + 2);
  runtime.disconnect();
});

test('coming back after a long time away opens a new socket without a word on screen', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const shown = runtime.snapshot();
  rig.background();
  await time.advance(120_000, 1000);
  assert.equal(runtime.snapshot().phase, 'online');
  rig.foreground(120_000);
  await time.advance(2000);
  assert.equal(S.sockets, 2);
  const now = runtime.snapshot();
  assert.deepEqual([now.phase, now.generation, now.calm?.line ?? null], ['online', shown.generation, null]);
  assert.ok((now.relinks ?? 0) > (shown.relinks ?? 0));
  runtime.disconnect();
});

test('a request waits through a relay loss for up to 60 s in all and then times out', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const waiting = outcome(runtime.request('chat.list', {}));
  rig.close(1006);
  S.dial = 'fail';
  await time.advance(59_000, 1000);
  assert.equal(runtime.snapshot().phase, 'offline');
  assert.equal(rig.sent().length, 1);
  await time.advance(2000, 1000);
  assert.deepEqual(await waiting, { error: 'Request timed out' });
  runtime.disconnect();
});

test('a read that got no answer is asked again under the same id 3 s after the computer returns', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const asked = runtime.request('chats.recent', {});
  rig.presence('p_first', 'gone');
  await time.advance(1000);
  rig.presence('p_first', 'online');
  await time.advance(2500);
  assert.equal(rig.sent().length, 1);
  await time.advance(1000);
  assert.equal(rig.sent().length, 2);
  assert.equal(rig.sent()[1].id, rig.sent()[0].id);
  rig.answer('recent');
  assert.equal(await asked, 'recent');
  runtime.disconnect();
});

test('a send the computer may have run before it restarted is not asked again but ended', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const sent = outcome(runtime.request('chat.send', {}));
  rig.presence('p_first', 'gone');
  await time.advance(1000);
  rig.presence('p_first', 'online');
  await time.advance(3500);
  assert.equal(rig.sent().length, 1);
  assert.deepEqual(await sent, { error: 'Connection closed' });
  runtime.disconnect();
});

test('a send lost in a relay blip, with the computer there all along, is asked again under the same id', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const sent = runtime.request('chat.send', {});
  rig.close(1006);
  await time.advance(5000);
  assert.equal(S.sockets, 2);
  assert.equal(rig.sent().length, 2);
  assert.equal(rig.sent()[1].id, rig.sent()[0].id);
  rig.answer({ sent: true });
  assert.deepEqual(await sent, { sent: true });
  runtime.disconnect();
});

test('subscriptions receive current events and can unsubscribe', async () => {
  rig.reset();
  const runtime = rig.create();
  let changes = 0;
  const received: any[] = [];
  const unsubscribe = runtime.subscribe(() => {
    changes++;
  });
  const unlisten = runtime.onEvent((event: any) => received.push(event));
  await runtime.start();
  await runtime.connect('p_first');
  const event = { id: 'event', t: 1, kind: 'event', ev: 'session.patch' };
  rig.push(event);
  assert.deepEqual(received, [event]);
  unlisten();
  unsubscribe();
  const count = changes;
  rig.push(event);
  runtime.disconnect();
  assert.equal(received.length, 1);
  assert.equal(changes, count);
});

test('a message is sent although it cannot be kept on the device', async () => {
  rig.reset();
  const runtime = await rig.online();
  runtime.send('c1', 'hi');
  await rig.settle();
  rig.answer({ capabilities: { sendId: true } });
  await rig.settle();
  rig.answer({ sent: true });
  await rig.settle();
  assert.deepEqual(
    rig.sent().map((m: any) => [m.method, m.params.text, typeof m.params.sendId]),
    [
      ['machine.hello', undefined, 'undefined'],
      ['chat.send', 'hi', 'string'],
    ],
  );
  assert.deepEqual(runtime.snapshot().outbox, [], 'the vault cannot keep it and the message still went');
  runtime.disconnect();
});

test('a cold start connects to the computer used last by itself, and a connection made by a tap is remembered', async () => {
  rig.reset();
  S.lastPair = 'p_first';
  const runtime = rig.create();
  await runtime.start();
  await rig.settle(20);
  assert.equal(runtime.snapshot().phase, 'online');
  assert.equal(runtime.snapshot().selectedPair, 'p_first');
  assert.deepEqual(S.savedLastPairs, ['p_first']);
  runtime.disconnect();
  await rig.settle(20);
  assert.equal(S.lastPair, null, 'leaving on purpose is not undone by the next launch');
  assert.equal(runtime.snapshot().phase, 'offline');
  rig.reset();
  const tapped = await rig.ready();
  await tapped.connect('p_first');
  await rig.settle(20);
  assert.equal(S.lastPair, 'p_first', 'a connection made by a tap is the one used last');
  tapped.disconnect();
});

test('a cold start with nothing to resume, or with the app busy, does not connect', async () => {
  rig.reset();
  const none = rig.create();
  await none.start();
  await rig.settle(20);
  assert.equal(none.snapshot().phase, 'ready');
  assert.deepEqual([none.snapshot().reconnect ?? null, !!none.snapshot().resuming], [null, false]);
  S.lastPair = 'gone';
  const stale = rig.create();
  await stale.start();
  await rig.settle(20);
  assert.deepEqual([stale.snapshot().phase, !!stale.snapshot().resuming], ['ready', false]);
  assert.equal(S.lastPair, null, 'and is forgotten');
  S.lastPairFails = true;
  const unreadable = rig.create();
  await unreadable.start();
  await rig.settle(20);
  assert.deepEqual([unreadable.snapshot().phase, !!unreadable.snapshot().resuming], ['ready', false]);
  S.lastPairFails = false;
  assert.equal(S.sockets, 0);
  // the user connected before the saved computer was read: that connection stays
  rig.listing({ p_first: 'online', p_second: 'online' });
  S.lastPair = 'p_second';
  const busy = rig.create();
  await busy.start().then(() => busy.connect('p_first'));
  await rig.settle(20);
  assert.equal(busy.snapshot().selectedPair, 'p_first');
  assert.equal(S.sockets, 1);
  busy.disconnect();
});

test('a cold start with the computer away waits for it on the open socket and goes online when it returns', async () => {
  rig.reset();
  S.lastPair = 'p_first';
  rig.listing({ p_first: 'gone' });
  const runtime = rig.create();
  await runtime.start();
  await rig.settle(20);
  assert.equal(runtime.snapshot().phase, 'offline');
  assert.equal(runtime.snapshot().reconnect?.pairId, 'p_first');
  rig.presence('p_first', 'online');
  assert.equal(runtime.snapshot().phase, 'online');
  assert.equal(runtime.snapshot().reconnect ?? null, null);
  assert.equal(S.sockets, 1);
  runtime.disconnect();
  assert.equal(runtime.snapshot().reconnect ?? null, null);
});

test('a computer the Mac removed while the app was closed is said once, forgotten, and offered no more', async () => {
  rig.reset();
  S.lastPair = 'p_first';
  rig.joined('p_first', false);
  const runtime = rig.create();
  await runtime.start();
  await rig.settle(20);
  assert.equal(runtime.snapshot().phase, 'ready');
  assert.match(runtime.snapshot().error!, /no longer paired/);
  assert.equal(runtime.snapshot().reconnect ?? null, null, 'waiting would not bring it back');
  assert.equal(S.lastPair, null);
  assert.ok(!runtime.snapshot().pairs.some((pair) => pair.pairId === 'p_first'));
  await assert.rejects(runtime.connect('p_first'), /Unknown pair/);
  runtime.disconnect();
});

test('signing out forgets the computer used last', async () => {
  rig.reset();
  S.lastPair = 'p_first';
  const runtime = rig.create();
  await runtime.start();
  await rig.settle();
  await runtime.signOut();
  assert.equal(S.lastPair, null);
  S.lastPair = 'p_first';
  await runtime.signIn();
  assert.equal(S.lastPair, null, 'a new sign-in starts with no computer chosen');
});

test('sign-in and pairing present their real states and can be cancelled', async () => {
  rig.reset();
  const runtime = await rig.ready();
  await runtime.signIn();
  assert.equal(runtime.snapshot().user?.id, 'new-user');
  await runtime.pair('{}', 'Phone');
  assert.equal(runtime.snapshot().safetyNumber, '123456');
  await runtime.cancelPairing();
  assert.equal(runtime.snapshot().phase, 'ready');
  await runtime.signOut();
  assert.equal(runtime.snapshot().phase, 'signedOut');
});

test('pair reply installs its channel before the next frame is processed', async () => {
  rig.reset();
  const runtime = await rig.online();
  rig.frame({ pair: 'p_12345678', dir: 'm2p', ctr: 0, nonce: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', box: 'AAAAAAAAAAAAAAAAAAAAAA==' });
  rig.frame({ pair: 'p_new', ctr: 1 });
  await rig.settle();
  assert.equal(rig.session('p_new').received.length, 1);
  runtime.disconnect();
});

test('a failed send ends only its request, and the connection stays', async () => {
  rig.reset();
  const runtime = await rig.online();
  S.failSend = true;
  await assert.rejects(runtime.request('chat.send', {}), /send failed/);
  S.failSend = false;
  assert.deepEqual([runtime.snapshot().phase, S.sockets], ['online', 1]);
  runtime.disconnect();
});

test('malformed pairing replies are ignored while storage errors surface', async () => {
  rig.reset();
  const runtime = await rig.online();
  const reply = { pair: 'p_12345678', dir: 'm2p', ctr: 0, nonce: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', box: 'AAAAAAAAAAAAAAAAAAAAAA==' };
  S.finishError = new SyntaxError('bad json');
  rig.frame(reply);
  await rig.settle();
  assert.equal(runtime.snapshot().phase, 'online');
  S.finishError = new Error('storage failed');
  rig.frame(reply);
  await rig.settle();
  assert.equal(runtime.snapshot().phase, 'error');
});

test('pairing joins the trusted relay through the one authenticated connection', async () => {
  rig.reset();
  S.usePairTransport = true;
  const runtime = await rig.ready();
  await runtime.pair('{}', 'Phone');
  assert.deepEqual(S.joined, ['p_new']);
  assert.equal(S.sockets, 1);
  runtime.disconnect();
});

test('startup, sign-in and pairing failures surface', async () => {
  rig.reset();
  S.openStorage = async () => {
    throw new Error('vault failed');
  };
  const bad = rig.create();
  await bad.start();
  assert.equal(bad.snapshot().phase, 'error');
  S.openStorage = async () => ({});
  const runtime = await rig.ready();
  S.failAuthorize = true;
  await assert.rejects(runtime.signIn(), /authorization failed/);
  S.failAuthorize = false;
  S.failPair = true;
  await assert.rejects(runtime.pair('{}', 'Phone'), /pairing failed/);
  S.failPair = false;
  assert.equal(runtime.snapshot().phase, 'error');
});

test('a removed pair ends the connection, a socket the relay closes does not, and malformed frames are ignored', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  rig.frame({ pair: 'bad', ctr: 0 });
  await rig.settle();
  assert.equal(runtime.snapshot().phase, 'online');
  rig.event({ ev: 'pair.removed', pair: 'p_first' });
  assert.equal(runtime.snapshot().phase, 'error');
  await rig.settle();
  S.pairs.push({ pairId: 'p_first', macId: 'mac1', relay: TEST_RELAY });
  const again = await rig.online();
  rig.close();
  await time.advance(100);
  assert.equal(again.snapshot().phase, 'online', 'a closed socket is reopened quietly, not shown as a loss');
  again.disconnect();
});

test('native socket uses a bearer header and encrypted send reaches the relay', async () => {
  rig.reset();
  const runtime = await rig.online();
  const previous = globalThis.WebSocket;
  let observed: any;
  globalThis.WebSocket = class {
    constructor(...args: any[]) {
      observed = args;
    }
  } as any;
  try {
    S.relayOptions.open(TEST_RELAY, 'secret');
    assert.equal(observed[2].headers.Authorization, 'Bearer secret');
    assert.ok(!observed[0].includes('secret'));
    await rig.session('p_first').options.send({});
  } finally {
    globalThis.WebSocket = previous;
    runtime.disconnect();
  }
});

test('a late browser sign-in cannot restore a signed-out account', async () => {
  rig.reset();
  const runtime = await rig.ready();
  let release!: () => void;
  S.authorizeGate = new Promise((resolve) => {
    release = resolve;
  });
  const signIn = runtime.signIn();
  await rig.settle();
  await runtime.signOut();
  release();
  await assert.rejects(signIn, /cancelled/);
  assert.equal(runtime.snapshot().user, null);
});

test('a malformed reply fails only its request; a malformed message with no request, or from a retired session, changes nothing', async () => {
  rig.reset();
  const runtime = await rig.online();
  const old = rig.session('p_first');
  const phase = runtime.snapshot().phase;
  const doomed = runtime.request('chat.list', {});
  old.options.onMalformed({ inReplyTo: null });
  old.options.onMalformed({ inReplyTo: 'r_unknown' });
  old.options.onMalformed({ inReplyTo: old.sent[0].id });
  await assert.rejects(doomed, { code: 'reply_unreadable', message: 'The computer sent a reply this phone could not read' });
  assert.equal(runtime.snapshot().phase, phase);
  assert.equal(runtime.snapshot().error ?? null, null);
  // a session retired by a reconnect cannot fail the new session's request
  runtime.disconnect();
  await runtime.connect('p_first');
  const fresh = rig.session('p_first');
  const next = runtime.request('chat.list', {});
  old.options.onMalformed({ inReplyTo: fresh.sent[0].id });
  fresh.options.onMessage({ kind: 'reply', inReplyTo: fresh.sent[0].id, ok: true, result: 'fine' });
  assert.equal(await next, 'fine');
  runtime.disconnect();
});

test('received frames are saved and acknowledged once per batch, and a frame that comes while that save runs is still taken', async () => {
  rig.reset();
  const runtime = await rig.online();
  const session = rig.session('p_first');
  const settle = async () => {
    for (let i = 0; i < 2000; i++) await Promise.resolve();
  };
  const base = session.flushes;
  for (let ctr = 1; ctr <= 130; ctr++) rig.frame({ pair: 'p_first', ctr });
  await settle();
  assert.equal(session.received.length, 130);
  assert.equal(session.flushes - base, 2, 'once after 128 frames and once for the 2 left');
  let release!: () => void;
  S.flushGate = new Promise<void>((resolve) => (release = resolve));
  rig.frame({ pair: 'p_first', ctr: 131 });
  await settle();
  rig.frame({ pair: 'p_first', ctr: 132 });
  await settle();
  assert.equal(session.received.length, 131, 'the second waits for the save of the first');
  S.flushGate = null;
  release();
  await settle();
  assert.equal(session.received.length, 132, 'and is not left behind once it ends');
  assert.equal(session.flushes - base, 4);
  runtime.disconnect();
});
