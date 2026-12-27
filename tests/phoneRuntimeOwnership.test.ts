// Runtime ownership rejects delayed storage, token and relay completions after disconnect.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig, TEST_RELAY } from './support/phone/runtime-rig.ts';
import { waitFor } from './support/waitFor.ts';

const S = rig.state;
const deferred = () => {
  let resolve!: (v: any) => void;
  const promise = new Promise<any>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
const frame = {
  pair: 'p_12345678',
  dir: 'm2p',
  ctr: 0,
  nonce: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  box: 'AAAAAAAAAAAAAAAAAAAAAA==',
};

test('empty pair read after disconnect cannot revive routing or open the socket', async () => {
  rig.reset();
  const runtime = await rig.ready();
  const gate = deferred();
  S.vaultOver.pairs = () => gate.promise;
  const pending = runtime.connect('p_first');
  await rig.settle();
  runtime.disconnect();
  gate.resolve([]);
  await assert.rejects(pending, /cancelled/);
  assert.equal(S.sockets, 0);
});

test('late token cannot open a retired connection', async () => {
  rig.reset();
  const runtime = await rig.ready();
  const gate = deferred();
  S.authOver.token = () => gate.promise;
  const pending = runtime.connect('p_first');
  await rig.settle(5);
  runtime.disconnect();
  gate.resolve('token');
  await assert.rejects(pending, /cancelled/);
  await rig.settle();
  assert.equal(S.sockets, 0);
});

test('late socket hello cannot publish online after disconnect', async () => {
  rig.reset();
  const runtime = await rig.ready();
  const gate = deferred();
  S.relayOver.connect = () => gate.promise;
  const pending = runtime.connect('p_first');
  await rig.settle(5);
  runtime.disconnect();
  gate.resolve({ pairs: [{ pair: 'p_first', joined: true, peerOnline: true }] });
  await assert.rejects(pending, /cancelled/);
  await rig.settle();
  assert.notEqual(runtime.snapshot().phase, 'online');
  assert.equal(runtime.snapshot().selectedPair, null);
});

test('unexpected frame accessor error terminates the connection visibly', async () => {
  rig.reset();
  const runtime = await rig.online();
  rig.frame({
    ctr: 0,
    get pair() {
      throw new Error('invalid frame');
    },
  });
  await rig.settle();
  assert.equal(runtime.snapshot().phase, 'error');
  runtime.disconnect();
});

test('requests before connection and sign-out after unavailable storage fail visibly', async () => {
  rig.reset();
  const runtime = rig.create();
  await assert.rejects(runtime.request('chat.list', {}), /Connect/);
  const broken = rig.create();
  // This runtime has not opened storage, so sign-out cannot silently report success.
  await assert.rejects(broken.signOut(), /storage unavailable/);
});

test('a pair stored for another relay cannot be opened', async () => {
  rig.reset();
  S.pairs = [{ pairId: 'p_first', relay: 'wss://other.example/v1/ws' }];
  const runtime = await rig.ready();
  await assert.rejects(runtime.connect('p_first'), /relay does not match/);
  runtime.disconnect();
});

test('token refresh starts before an already aging access token expires', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  S.tokenExpiresIn = 120000;
  const runtime = await rig.online();
  await time.advance(59000, 1000);
  assert.equal(S.refreshes, 0);
  await time.advance(2000, 1000);
  assert.equal(S.refreshes, 1);
  assert.ok(S.authenticated > 0);
  assert.equal(runtime.snapshot().phase, 'online');
  runtime.disconnect();
});

test('late token refresh cannot authenticate or restore a retired socket', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const gate = deferred();
  S.authOver.token = () => gate.promise;
  await time.advance(600000, 1000);
  runtime.disconnect();
  gate.resolve('token');
  await time.advance(1000, 100);
  assert.notEqual(runtime.snapshot().phase, 'online');
  assert.equal(S.authenticated, 0);
  assert.equal(S.sockets, 1);
});

test('a token renewed for a socket that is gone is not used on the next one', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const gate = deferred();
  S.authOver.token = () => gate.promise;
  await time.advance(600000, 1000);
  runtime.disconnect();
  delete S.authOver.token;
  await runtime.connect('p_first');
  assert.equal(S.sockets, 2);
  gate.resolve('the first sign-in’s token');
  await time.advance(1000, 100);
  assert.equal(S.authenticated, 0);
  assert.equal(runtime.snapshot().phase, 'online');
});

test('snapshot omits private pair material and is detached from vault data', async () => {
  rig.reset();
  S.pairs = [{ pairId: 'p_first', macId: 'mac', relay: TEST_RELAY, tx: { chain: 'secret' } }];
  const runtime = await rig.ready();
  const snapshot = runtime.snapshot();
  assert.deepEqual(snapshot.pairs, [{ pairId: 'p_first', macId: 'mac' }]);
  snapshot.pairs[0].macId = 'changed';
  assert.equal(runtime.snapshot().pairs[0].macId, 'mac');
});

test('pair commit finishing after disconnect cannot publish a retired pair', async () => {
  rig.reset();
  const gate = deferred();
  S.pairingOver = () => ({ finish: () => gate.promise });
  const runtime = await rig.online();
  rig.frame(frame);
  await rig.settle(1);
  runtime.disconnect();
  gate.resolve({ pairId: 'p_new' });
  await rig.settle(4);
  assert.equal(runtime.snapshot().selectedPair, null);
  assert.notEqual(runtime.snapshot().phase, 'ready');
});

test('missing account and non-error storage failures produce bounded UI state', async () => {
  rig.reset();
  S.authOver.restore = async () => null;
  const signedOut = rig.create();
  await signedOut.start();
  assert.equal(signedOut.snapshot().phase, 'signedOut');
  assert.equal(signedOut.snapshot().user, null);
  rig.reset();
  S.openStorage = async () => {
    throw 'unavailable';
  };
  const broken = rig.create();
  await broken.start();
  assert.equal(broken.snapshot().error, 'Operation failed');
});

test('a lost socket is dialled again by itself and the screens see nothing; leaving the last subscriber removes the lifecycle listener', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  const generation = runtime.snapshot().generation;
  rig.close();
  await time.advance(1500);
  assert.equal(S.sockets, 2);
  rig.foreground(0);
  rig.foreground(0);
  await time.advance(500);
  assert.equal(S.sockets, 2);
  assert.equal(runtime.snapshot().phase, 'online');
  assert.equal(runtime.snapshot().generation, generation);
  assert.ok(S.foregroundHook);
  rig.unsubscribe(runtime);
  assert.equal(S.foregroundHook, null);
  runtime.disconnect();
});

test('a socket that cannot be dialled again leaves the phase online for 3 s and then tells the person, keeping the computer chosen', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  const runtime = await rig.online();
  S.dial = 'fail';
  rig.close();
  await time.advance(1500);
  assert.equal(runtime.snapshot().phase, 'online');
  await time.advance(3000);
  assert.equal(runtime.snapshot().phase, 'offline');
  assert.equal(runtime.snapshot().selectedPair, 'p_first');
  runtime.disconnect();
});

test('reply and send failures without error objects use safe messages', async () => {
  rig.reset();
  const runtime = await rig.online();
  const reply = runtime.request('chat.list', {});
  rig.push({ kind: 'reply', inReplyTo: rig.sent()[0].id, ok: false });
  await assert.rejects(reply, /Request failed/);
  S.sessionOver.send = async () => {
    throw 'secret';
  };
  await assert.rejects(runtime.request('chat.list', {}), /Send failed/);
  runtime.disconnect();
});

test('late account restoration cannot publish after disconnect', async () => {
  rig.reset();
  const gate = deferred();
  S.authOver.restore = () => gate.promise;
  const runtime = rig.create();
  const start = runtime.start();
  await rig.settle(4);
  runtime.disconnect();
  gate.resolve({ user: { id: 'old' } });
  await start;
  assert.equal(runtime.snapshot().user, null);
});

test('late account installation cannot publish after sign-out', async () => {
  rig.reset();
  const runtime = await rig.ready();
  const gate = deferred();
  let installing = false;
  S.authOver.install = async () => {
    installing = true;
    await gate.promise;
  };
  const signIn = runtime.signIn();
  const outcome = signIn.then(
    () => 'signed in',
    (error: Error) => error.message,
  );
  await waitFor(() => installing, 'the account installation');
  await runtime.signOut();
  gate.resolve(null);
  assert.match(await outcome, /cancelled/);
  assert.equal(runtime.snapshot().user, null);
  assert.equal(runtime.snapshot().phase, 'signedOut');
});

test('a sign-in retired while the browser is open or while the pairs are read ends cancelled and publishes nothing', async () => {
  rig.reset();
  const runtime = await rig.ready();
  const browser = deferred();
  S.authorizeGate = browser.promise;
  const first = runtime.signIn().then(
    () => 'signed in',
    (error: Error) => error.message,
  );
  await rig.settle(8);
  runtime.disconnect();
  browser.resolve(null);
  assert.match(await first, /cancelled/);
  S.authorizeGate = null;
  const read = deferred();
  let reading = false;
  S.vaultOver.pairs = async () => {
    reading = true;
    await read.promise;
    return [];
  };
  const second = runtime.signIn().then(
    () => 'signed in',
    (error: Error) => error.message,
  );
  await waitFor(() => reading, 'the pair read');
  runtime.disconnect();
  read.resolve(null);
  await second;
  assert.equal(runtime.snapshot().user?.id, 'user');
});

test('start asks for storage once, and a start retired while storage opens publishes nothing', async () => {
  rig.reset();
  let opened = 0;
  const gate = deferred();
  S.openStorage = async () => {
    opened++;
    await gate.promise;
    return {};
  };
  const runtime = rig.create();
  const first = runtime.start();
  const again = runtime.start();
  assert.equal(first, again);
  await rig.settle(4);
  runtime.disconnect();
  gate.resolve(null);
  await first;
  assert.equal(opened, 1);
  assert.equal(runtime.snapshot().user, null);
});

test('an old draining callback cannot consume the replacement inbox', async () => {
  rig.reset();
  const runtime = await rig.online();
  const old = deferred();
  let receives = 0;
  let gate: Promise<any> = old.promise;
  S.sessionOver.receive = async () => {
    receives++;
    await gate;
  };
  rig.frame({ pair: 'p_first', ctr: 1 });
  await rig.settle(1);
  runtime.disconnect();
  await runtime.connect('p_first');
  const current = deferred();
  gate = current.promise;
  receives = 0;
  rig.frame({ pair: 'p_first', ctr: 2 });
  rig.frame({ pair: 'p_first', ctr: 3 });
  await rig.settle(1);
  assert.equal(receives, 1);
  old.resolve(null);
  await rig.settle(3);
  assert.equal(receives, 1);
  current.resolve(null);
  await rig.settle(5);
  assert.equal(receives, 2);
  runtime.disconnect();
});

test('sign-in invalidated during startup or install-id read cannot open the browser', async () => {
  rig.reset();
  const first = rig.create();
  const startup = deferred();
  S.authOver.restore = () => startup.promise;
  const start = first.start();
  await rig.settle(4);
  const signing = first.signIn();
  first.disconnect();
  startup.resolve({ user: { id: 'user' } });
  await start;
  await assert.rejects(signing, /cancelled/);
  delete S.authOver.restore;
  const second = await rig.ready();
  const gate = deferred();
  S.vaultOver.getInstallId = () => gate.promise;
  const pending = second.signIn();
  await rig.settle(4);
  second.disconnect();
  gate.resolve('install');
  await assert.rejects(pending, /cancelled/);
});

test('unexpected and short pairing frames do not interrupt a connected pair', async () => {
  rig.reset();
  let status = 'idle';
  S.pairingOver = () => ({ status: () => status });
  const runtime = await rig.online();
  const short = { pair: 'p_12345678', dir: 'm2p', ctr: 0, nonce: 'AA==', box: 'AAAAAAAAAAAAAAAAAAAAAA==' };
  rig.frame(short);
  await rig.settle(2);
  status = 'waiting';
  rig.frame(short);
  await rig.settle(2);
  assert.equal(runtime.snapshot().phase, 'online');
  runtime.disconnect();
});
