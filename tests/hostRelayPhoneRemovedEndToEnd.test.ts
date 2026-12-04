// #5750 end to end over a real relay, a real `bin serve` Host, the Mac's courier (electron/host/phoneEnroll.cjs) and the phone's own modules: a phone removed on the Host hears that it was removed through its relay link, revokes its own pair, tells the Mac, and is not enrolled again by its own repair; the Host and the relay keep nothing of it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import WebSocket from 'ws';
import { createNodePrimitives } from '../shared/remote/nodePrimitives.mjs';
import { createPhoneRelay } from '../shared/remote/phoneRelay.mjs';
import { createPhoneHosts, HEAL_AFTER_MS } from '../shared/remote/phoneHosts.mjs';
import { createCardStore } from '../mobile/src/remote/hostCards';
import { createPaths } from '../host/src/paths.mjs';
import { startFakeHost, startRelayRig } from './support/hostPhoneKit.ts';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { createPhoneEnroll } = require('../electron/host/phoneEnroll.cjs');

const base = fs.realpathSync(fs.mkdtempSync('/tmp/rpr-'));
after(() => fs.rmSync(base, { recursive: true, force: true }));
const MACHINE = 'ssh:box';

test('a phone removed on the Host: it hears so, gives its relay pair back and is not enrolled again; the Host and the relay keep nothing', async (t) => {
  const relay = await startRelayRig();
  t.after(() => relay.close());
  const host = await startFakeHost(base);
  t.after(() => host.stop());
  const app = await host.connect();
  const courier = createPhoneEnroll({
    file: path.join(base, 'direct.json'),
    paired: async () => ({ call: (m: string, p?: object) => app.request(m, p), close: () => undefined }),
    allowed: () => true,
  });
  const prim = createNodePrimitives();
  const identity = { ed: prim.edKeypair() };
  let stored: Record<string, any> = {};
  let enrollments = 0;
  const clock = { now: 1000 };
  let phones: ReturnType<typeof createPhoneHosts>;
  const lanes: { close: () => void }[] = [];
  t.after(() => lanes.forEach((l) => l.close()));
  phones = createPhoneHosts({
    prim,
    vault: {
      getHosts: async () => stored,
      putHost: async (id: string, r: object) => void (stored = { ...stored, [id]: r }),
      removeHost: async (id: string) => {
        const { [id]: _gone, ...rest } = stored;
        stored = rest;
        return true;
      },
      getIdentity: async () => identity,
    } as any,
    lane: () => {
      const link = createPhoneRelay({
        open: (url: string, token: string) => new WebSocket(url, { headers: { authorization: `Bearer ${token}` } }),
        onFrame: (f: unknown) => phones.handleFrame(f),
        onEvent: (e: any) => phones.handleEvent(e),
        onClose: () => undefined,
      });
      lanes.push(link);
      return {
        connect: async () => void (await link.connect(`${relay.url}?as=hostlink`, await relay.keys.sign('u1', 'ph1', { kind: 'phone' }))),
        request: (m: any) => link.request(m),
        send: (f: any) => link.send(f),
        close: () => link.close(),
        connected: () => link.connected(),
      };
    },
    macEnroll: (id: string, p: any) => (enrollments++, courier.enroll(id, 'pair1', p, 'build-box')),
    macForget: (id: string) => courier.forget(id, 'pair1'),
    cards: createCardStore(),
    relayUrl: relay.url,
    deviceName: () => 'Test phone',
    changed: () => undefined,
    timers: { setInterval: () => 0, clearInterval: () => undefined, now: () => clock.now },
  });
  const clients = async () => ((await app.request('host.clients')) as any).clients.filter((c: any) => c.kind === 'phone');
  const kept = () => {
    const file = path.join(createPaths({ dataDir: host.dir, env: {} }).configDir, 'relay.json');
    return JSON.parse(fs.readFileSync(file, 'utf8')).links;
  };
  const relayRows = async () => Number((await relay.db.query('SELECT count(*) AS c FROM relay_hosts')).rows[0].c);

  await phones.setUp(MACHINE);
  assert.equal(phones.setupState(MACHINE), 'idle');
  await waitFor(() => phones.refresh(MACHINE), 'the phone to reach the Host', { timeoutMs: 45_000 });
  const [mine] = await clients();
  assert.ok(mine, 'the phone is a client of the Host');

  // the Host removes the phone: Remove on a machine page or the command line, not the phone's own Mac switch
  assert.deepEqual(await app.request('host.clientRemove', { fingerprint: mine.fingerprint }), { removed: true });
  // the Mac still reaches the machine, so the phone's own repair is in play while it keeps reading
  phones.macSays([MACHINE]);
  await waitFor(
    async () => {
      await phones.refresh(MACHINE);
      clock.now += HEAL_AFTER_MS;
      return !phones.enrolled(MACHINE) || enrollments > 1;
    },
    'the phone to learn it was removed',
    { timeoutMs: 45_000 },
  );
  assert.equal(enrollments, 1, 'it did not enrol itself again');
  assert.equal(phones.enrolled(MACHINE), false);
  assert.deepEqual(await clients(), [], 'the Host has no such client');
  assert.deepEqual(courier.list(MACHINE), [], 'the Mac forgot it too');
  await waitFor(() => kept().length === 0, 'the Host to keep no relay link', { timeoutMs: 10_000 });
  await waitFor(async () => (await relayRows()) === 0, 'the relay to keep no enrollment', { timeoutMs: 10_000 });
});
