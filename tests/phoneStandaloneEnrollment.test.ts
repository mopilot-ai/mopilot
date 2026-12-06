// Direct Host enrollment proves and commits one specific attempt, even when the relay, vault or active phone changes mid-pairing.
import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import { createNodePrimitives } from '../shared/remote/nodePrimitives.mjs';
import { createStandaloneEnrollment } from '../shared/remote/phoneStandaloneEnrollment.mjs';
import { readHostPairOffer, sealHostPairReply } from '../shared/remote/standaloneHostPair.mjs';
import { deferred, tick } from './support/async-scenarios.ts';

const HOST_KEY = 'abcd'.repeat(8);

function rig(t: TestContext) {
  const prim = createNodePrimitives();
  const identity = { phoneId: 'phone', ed: prim.edKeypair() };
  const recorder: any[] = [];
  const probes = new Map();
  let online = false;
  let closes = 0;
  let connects = 0;
  let record: any;
  let seen: any;
  const defaults = {
    request(msg: any) {
      if (msg.t === 'host.list') return { hosts: [{ host: seen.hostId, pair: seen.pairId, online: true }] };
    },
    async verify() {
      return { features: ['momo'] };
    },
    async persist(...args: any[]) {
      recorder.push(['put', ...args]);
    },
  };
  const lane = {
    connected: () => online,
    async connect() {
      connects++;
      online = true;
    },
    async request(msg: any) {
      recorder.push([msg.t, msg.host]);
      return defaults.request(msg);
    },
  };
  const begin = createStandaloneEnrollment({
    prim,
    vault: { getIdentity: async () => identity, putHost: (...args: unknown[]) => defaults.persist(...args) } as any,
    relayUrl: 'wss://relay.example/v1/ws',
    deviceName: () => 'Phone',
    lane: () => lane as any,
    records: () => (record ? { [record.machineId]: record } : {}),
    pairingSessions: probes,
    makeSession: () => ({ connect: () => defaults.verify(), close: () => closes++ }) as any,
    adopt: (_id, kept) => (record = kept),
  });
  const controller = new AbortController();
  t.after(() => controller.abort());
  const start = async () => {
    const attempt = await begin(controller.signal);
    seen = readHostPairOffer(attempt.code);
    const key = () => Buffer.from(prim.x25519Base(prim.randomBytes(32))).toString('base64');
    const reply = sealHostPairReply(prim, seen, { name: 'Target', hostKey: HOST_KEY, hostPub: key(), hostEphPub: key() });
    return { attempt, reply, offer: seen };
  };
  return {
    controller,
    recorder,
    defaults,
    probes,
    start,
    current: () => record,
    setRecord: (value: any) => (record = value),
    offline: () => (online = false),
    closes: () => closes,
    connects: () => connects,
  };
}

test('a terminal repair keeps the machine ID and revokes its previous link only after the replacement is stored', async (t) => {
  const r = rig(t);
  r.setRecord({ machineId: 'existing-machine', hostId: 'old-link', hostKey: HOST_KEY });
  const { attempt, reply } = await r.start();
  r.offline();
  assert.deepEqual(await attempt.accept(reply), { machineId: 'existing-machine', name: 'Target' });
  assert.equal(r.connects(), 2);
  assert.equal(r.closes(), 0);
  assert.deepEqual(r.current().features, ['momo']);
  assert.deepEqual(r.recorder.at(-2)?.slice(-2), ['phone', 'old-link']);
  assert.deepEqual(r.recorder.at(-1), ['host.revoke', 'old-link']);
  assert.equal(r.probes.size, 0);
});

test('aborting a pending proof closes the temporary connection and cannot adopt its late answer', async (t) => {
  const r = rig(t);
  const { attempt, reply, offer } = await r.start();
  const verifying = deferred();
  const answer = deferred<{ features: string[] }>();
  r.defaults.verify = () => {
    verifying.resolve();
    return answer.promise;
  };
  const accept = attempt.accept(reply);
  await verifying.promise;
  await assert.rejects(attempt.accept(reply), /already in use/);
  r.controller.abort();
  assert.deepEqual(r.recorder.at(-1), ['host.revoke', offer.hostId]);
  answer.resolve({ features: ['momo'] });
  await assert.rejects(accept, /pairing ended/);
  assert.equal(r.probes.size, 0);
  assert.ok(r.closes() >= 1);
  assert.equal(r.current(), undefined);
  assert.equal(
    r.recorder.some(([kind]) => kind === 'put'),
    false,
  );
});

test('failed persistence revokes only the attempted link and leaves the existing enrollment in place', async (t) => {
  const r = rig(t);
  const old = { machineId: 'existing', hostId: 'old-link', hostKey: HOST_KEY };
  r.setRecord(old);
  r.defaults.persist = async () => {
    throw new Error('vault changed');
  };
  const { attempt, reply, offer } = await r.start();
  await assert.rejects(attempt.accept(reply), /vault changed/);
  assert.equal(r.current(), old);
  assert.equal(r.probes.size, 0);
  assert.equal(r.closes(), 1);
  assert.deepEqual(
    r.recorder.filter(([kind]) => kind === 'host.revoke'),
    [['host.revoke', offer.hostId]],
  );
  await assert.rejects(attempt.accept(reply), /pairing ended/);
});

test('a refused registration tries cleanup and cannot expose a pairing code to the phone', async (t) => {
  const r = rig(t);
  r.defaults.request = (msg) => {
    throw new Error(msg.t === 'host.register' ? 'register refused' : 'relay offline');
  };
  const warn = t.mock.method(console, 'warn', () => undefined);
  await assert.rejects(r.start(), /register refused/);
  assert.deepEqual(
    r.recorder.map(([kind]) => kind),
    ['host.register', 'host.revoke'],
  );
  assert.equal(warn.mock.callCount(), 1);
});

test('a terminal reply can precede the live relay link, but cannot adopt until that exact pair is online', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const r = rig(t);
  const { attempt, reply, offer } = await r.start();
  const pending = deferred<void>();
  let listed = 0;
  r.defaults.request = (msg) => {
    if (msg.t !== 'host.list') return;
    if (++listed === 1) {
      pending.resolve();
      return { hosts: [{ host: offer.hostId, pair: 'other-pair', online: true }] };
    }
    return { hosts: [{ host: offer.hostId, pair: offer.pairId, online: true }] };
  };
  const accepting = attempt.accept(reply);
  await pending.promise;
  await tick();
  assert.equal(r.current(), undefined);
  t.mock.timers.tick(200);
  assert.deepEqual(await accepting, { machineId: `host:${HOST_KEY}`, name: 'Target' });
  assert.equal(listed, 2);
});

test('when the target never comes online the proof is retired without storing an enrollment', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const r = rig(t);
  const { attempt, reply } = await r.start();
  r.defaults.request = (msg) => {
    if (msg.t !== 'host.list') return;
    t.mock.timers.setTime(Date.now() + 5000);
    return { hosts: [] };
  };
  await assert.rejects(attempt.accept(reply), /has not connected to the relay/);
  assert.equal(r.current(), undefined);
  assert.equal(r.closes(), 1);
  assert.equal(r.probes.size, 0);
});
