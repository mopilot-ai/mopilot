// A phone enrolls and reads a MoMo Host over the real relay and CLI, without a desktop pair or desktop process.
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import WebSocket from 'ws';
import { createNodePrimitives } from '../shared/remote/nodePrimitives.mjs';
import { createPhoneHosts } from '../shared/remote/phoneHosts.mjs';
import { createPhoneRelay } from '../shared/remote/phoneRelay.mjs';
import { phoneHostPublicKey } from '../shared/remote/phoneHost.mjs';
import { MAX_HOST_PAIR_TEXT, makeHostPairOffer, readHostPairOffer, sealHostPairReply } from '../shared/remote/standaloneHostPair.mjs';
import { loadConfig } from '../relay/src/config.mjs';
import { createVerifier } from '../relay/src/auth.mjs';
import { createRelay } from '../relay/src/server.mjs';
import { main } from '../host/src/cli.mjs';
import { enrollPhone, enrollPhoneCommand } from '../host/src/enrollPhoneCommand.mjs';
import { createRelayLinks } from '../host/src/relayLink.mjs';
import { makeDb, makeKeys } from './support/relayKit.ts';
import { servedHost } from './support/hostClientsWorld.ts';
import { host, A } from './support/host/momoMoveWorld.ts';
import { openPhoneHomeMemory, createPhoneHome, crypto, sealedStore, INTENT_METHOD, VIEW_METHOD } from './support/phone/phoneHomeRig.ts';

test('the terminal code expires and another attempt cannot open a Host reply', () => {
  const prim = createNodePrimitives();
  const options = { prim, publicKey: phoneHostPublicKey(prim.edKeypair().pk), name: 'Phone', relayUrl: 'wss://relay.example/v1/ws' };
  let ms = 1000;
  const first = makeHostPairOffer({ ...options, now: () => ms });
  assert.equal(readHostPairOffer(first.input, ms).name, 'Phone');
  const wrong = makeHostPairOffer({ ...options, now: () => ms });
  assert.throws(() => wrong.open(first.input), /not the reply/);
  ms = first.expiresAt;
  assert.throws(() => readHostPairOffer(first.input, ms), /expired/);
  assert.throws(() => first.open('{}'), /expired/);
});

test('the terminal limits pasted messages and the phone refuses a sealed reply with an incomplete key', () => {
  const prim = createNodePrimitives();
  const publicKey = phoneHostPublicKey(prim.edKeypair().pk);
  const pair = makeHostPairOffer({ prim, publicKey, name: '   ', relayUrl: 'wss://relay.example/v1/ws' });
  const offer = readHostPairOffer(pair.input);
  assert.equal(offer.name, 'Phone');
  assert.throws(() => readHostPairOffer('x'.repeat(MAX_HOST_PAIR_TEXT + 1)), /Invalid phone pairing code/);
  assert.throws(() => pair.open('x'.repeat(MAX_HOST_PAIR_TEXT + 1)), /Invalid Host reply/);
  assert.throws(() => pair.open('half a paste'), /not the reply/);
  const key = Buffer.from(prim.x25519Base(prim.randomBytes(32))).toString('base64');
  for (const fields of [{ hostEphPub: '' }, { hostPub: '' }, { name: '' }, { hostKey: 'not-a-host' }]) {
    const reply = sealHostPairReply(prim, offer, {
      hostKey: 'a'.repeat(32),
      name: 'Host',
      hostPub: key,
      hostEphPub: key,
      ...fields,
    });
    assert.throws(() => pair.open(reply), /not the reply/);
  }
});

test('the phone pairs at the target terminal and opens the existing home without any desktop', async (t) => {
  const prim = createNodePrimitives();
  const keys = await makeKeys();
  const { db } = await makeDb();
  const config = loadConfig({ AUTH_PUBLIC_KEY: keys.publicPem, DATABASE_URL: 'postgres://unused' });
  const relay = createRelay({
    config,
    db: db as any,
    verifier: createVerifier({ ...config.auth, publicKeyPem: keys.publicPem }),
    send: null,
  });
  const port = await relay.listen(0, '127.0.0.1');
  t.after(() => relay.close());
  const relayUrl = `ws://127.0.0.1:${port}/v1/ws`;
  const { home } = await host(t, A, { granted: false });
  let links: ReturnType<typeof createRelayLinks>;
  const world = await servedHost(t, { momo: home, relay: { enroll: (p: any, options: any) => links.enroll(p, options) } });
  links = createRelayLinks({ ...world.paths });
  t.after(() => links.close());
  let records: Record<string, any> = {};
  const token = await keys.sign('a1', 'phone1', { kind: 'phone' });
  const controller = new AbortController();
  t.after(() => controller.abort());
  const identity = { phoneId: 'phone1', ed: prim.edKeypair() };
  const listeners = new Set<() => void>();
  const phones: ReturnType<typeof createPhoneHosts> = createPhoneHosts({
    prim,
    relayUrl,
    deviceName: () => 'Phone',
    changed: () => listeners.forEach((fn) => fn()),
    cards: { list: () => [], setPending() {}, sending() {}, settle() {} },
    vault: {
      getIdentity: async () => identity,
      getHosts: async () => structuredClone(records),
      putHost: async (id, r, deviceId) => {
        assert.equal(deviceId, 'phone1');
        records = { ...records, [id]: r };
      },
      removeHost: async (id, expected) => {
        if (records[id]?.hostId !== expected) return false;
        const { [id]: _old, ...rest } = records;
        records = rest;
        return true;
      },
    },
    macEnroll: async () => assert.fail('no desktop enrollment'),
    macForget: async () => assert.fail('no desktop removal'),
    lane: () => {
      const socket = createPhoneRelay({
        open: (url, key) => new WebSocket(url, { headers: { authorization: `Bearer ${key}` } }),
        onClose() {},
        onFrame: phones.handleFrame,
        onEvent: phones.handleEvent,
      });
      return { ...socket, connect: async () => void (await socket.connect(`${relayUrl}?as=hostlink`, token)) };
    },
  });
  t.after(() => phones.background());
  const pair = await phones.beginStandalonePair(controller.signal);
  const printed: string[] = [];
  const errors: string[] = [];
  assert.equal(
    await main(['enroll-phone', '--data-dir', world.paths.dataDir], {
      stdin: Readable.from([`\n${pair.code}\n`]),
      out: (v) => printed.push(v),
      err: (v) => errors.push(v),
    }),
    0,
    errors.join('\n'),
  );
  assert.equal(Object.keys(records).length, 0, 'a relay registration is not a pairing');
  await assert.rejects(pair.accept('{}'), /not the reply/);
  const { machineId } = await pair.accept(printed[1]);
  assert.equal(phones.enrolled(machineId), true);
  assert.equal(world.pairing.list()[0].kind, 'phone');
  assert.notEqual(
    records[machineId].authEd.pk,
    Buffer.from(identity.ed.pk).toString('base64'),
    'desktop cleanup cannot revoke this client key',
  );
  phones.background(); // the encrypted enrollment, not the pending in-memory handshake, owns later sessions
  await phones.load();
  assert.equal(
    await enrollPhoneCommand({ paths: world.paths, stdin: Readable.from([`${pair.code}\n`]), out: assert.fail, err: () => {} }),
    1,
  );
  const composed = createPhoneHome({
    sessions: phones,
    account: () => 'a1',
    onChange: (fn: () => void) => (listeners.add(fn), () => listeners.delete(fn)),
    memory: await openPhoneHomeMemory({ store: sealedStore(), crypto, user: 'a1' }),
    newId: () => 'test-turn-00001',
  });
  t.after(() => composed.dispose());
  const before = await composed.channel.request(VIEW_METHOD, {});
  assert.equal(before.view.home.homeMachineId, null);
  const refused = await composed.channel.request(INTENT_METHOD, { intent: { kind: 'choose-home', machineId } });
  assert.equal(refused.ok, false, 'a fresh phone is not account-wide proof that no home exists');
  assert.equal(home.status().home, null);
  // Provision the fixture's existing home as the owner's setup would, not as the phone.
  await home.grant({ account: 'a1', features: ['momo'] });
  await home.start({ name: A.name });
  await composed.refresh();
  assert.equal((await composed.channel.request(VIEW_METHOD, {})).view.home.homeMachineId, A.homeId);
  assert.equal(home.status().home.leaseEpoch, 1);
  const session = await phones.session(machineId);
  assert.equal((await session.request('host.momoStatus')).home.homeId, A.homeId);
  await assert.rejects(session.request('host.momoHomeStart', { name: 'Other', floor: 100 }), { code: 'forbidden' });
  assert.equal(home.status().home.leaseEpoch, 1);
  const priorPair = records[machineId].pairId;
  const replacement = await phones.beginStandalonePair(controller.signal);
  const replacementReply: string[] = [];
  assert.equal(
    await enrollPhoneCommand({
      paths: world.paths,
      stdin: Readable.from([`${replacement.code}\n`]),
      out: (line) => replacementReply.push(line),
      err: (line) => errors.push(line),
    }),
    0,
    errors.join('\n'),
  );
  assert.equal((await replacement.accept(replacementReply[1])).machineId, machineId);
  assert.notEqual(records[machineId].pairId, priorPair);
  assert.equal(session.state, 'closed');
  const renewed = await phones.session(machineId);
  assert.equal((await renewed.request('host.momoStatus')).home.homeId, A.homeId);
  assert.deepEqual(await phones.forget(machineId), { complete: true });
  assert.equal(phones.enrolled(machineId), false);
});

test('terminal enrollment does not add a client without a verified, unexpired phone offer and Host identity', async (t) => {
  const prim = createNodePrimitives();
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const { input, expiresAt } = makeHostPairOffer({
    prim,
    publicKey: phoneHostPublicKey(prim.edKeypair().pk),
    name: 'Phone',
    relayUrl: 'wss://relay.example/v1/ws',
  });
  const calls: string[] = [];
  let own: object = {};
  let fastForward = false;
  const call = async (method: string) => {
    calls.push(method);
    if (method === 'host.challenge') return own;
    assert.equal(method, 'host.clients');
    if (fastForward) t.mock.timers.setTime(expiresAt);
    return { clients: [] };
  };
  await assert.rejects(enrollPhone({ input, call }), /Start MoPilot Host/);
  own = { hostId: 'a'.repeat(32) };
  fastForward = true;
  await assert.rejects(enrollPhone({ input, call }), /expired/);
  assert.deepEqual(calls, ['host.challenge', 'host.clients', 'host.challenge', 'host.clients']);
});

test('the Host never prints a reply for a conflicting key, an unconfirmed add, or an incomplete relay link', async () => {
  const prim = createNodePrimitives();
  const publicKey = phoneHostPublicKey(prim.edKeypair().pk);
  const fingerprint = createHash('sha256').update(publicKey).digest('hex');
  const { input } = makeHostPairOffer({ prim, publicKey, name: 'Phone', relayUrl: 'wss://relay.example/v1/ws' });
  for (const [mode, message, last] of [
    ['conflict', /already registered as another kind/, 'host.clients'],
    ['add', /did not allow the phone/, 'host.clientAdd'],
    ['pub', /did not keep the direct link/, 'host.relayEnroll'],
    ['eph', /did not keep the direct link/, 'host.relayEnroll'],
  ] as const) {
    const called: string[] = [];
    await assert.rejects(
      enrollPhone({
        input,
        async call(method, p) {
          called.push(method);
          if (method === 'host.challenge') return { hostId: 'a'.repeat(32) };
          if (method === 'host.clients') return { clients: [{ fingerprint, kind: mode === 'conflict' ? 'desktop' : 'phone' }] };
          if (method === 'host.clientAdd') return { fingerprint: mode === 'add' ? 'wrong' : fingerprint };
          assert.equal(method, 'host.relayEnroll');
          assert.equal((p as { createOnly: boolean }).createOnly, true);
          return mode === 'pub' ? {} : { hostPub: 'key-without-the-ephemeral-key' };
        },
      }),
      message,
    );
    const protocol = ['host.challenge', 'host.clients', 'host.clientAdd', 'host.relayEnroll'];
    assert.deepEqual(called, protocol.slice(0, protocol.indexOf(last) + 1));
  }
});

test('a terminal with no input or an oversized code cannot open the Host socket', async () => {
  const err: string[] = [];
  let socketReads = 0;
  const run = (stdin: NodeJS.ReadableStream | null) =>
    enrollPhoneCommand({
      paths: {
        get socketPath() {
          socketReads++;
          return 'socket-path-must-not-be-used';
        },
      },
      stdin,
      out: assert.fail,
      err: (line) => err.push(line),
    });
  assert.equal(await run(null), 1);
  assert.deepEqual(err, []);
  assert.equal(socketReads, 0);
  assert.equal(await run(Readable.from(['x'.repeat(MAX_HOST_PAIR_TEXT + 1)])), 1);
  assert.match(err.at(-1)!, /Could not pair the phone/);
  assert.equal(socketReads, 0);
});
