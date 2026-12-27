// The phone's standalone Host pairing on the real stack: an offer abandoned after the Host lane was let go of is still revoked on the relay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import WebSocket from 'ws';
import { createNodePrimitives } from '../shared/remote/nodePrimitives.mjs';
import { createDirectHosts } from '../mobile/src/remote/directHosts.ts';
import { startFakeHost, startRelayRig } from './support/hostPhoneKit.ts';
import { faultySocket, linkHooks, newLink, type WireEnv } from './support/phoneLinkFaults.ts';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { createPhoneEnroll } = require('../electron/host/phoneEnroll.cjs');

const MACHINE = 'ssh:box';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A real relay and Host, and a phone's direct paths enrolled with that Host over a path the test can break. */
async function startRig(t: { after: (fn: () => unknown) => void }, o: { idleMs?: number } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hl-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const relay = await startRelayRig();
  const host = await startFakeHost(base);
  const app = await host.connect();
  const courier = createPhoneEnroll({
    file: path.join(base, 'direct.json'),
    paired: async () => ({ call: (m: string, p?: object) => app.request(m, p), close: () => undefined }),
    allowed: () => true,
  });
  const prim = createNodePrimitives();
  const identity = { ed: prim.edKeypair() };
  let stored: Record<string, any> = {};
  const env: WireEnv = {
    link: newLink(),
    sockets: [],
    silent: new WeakSet(),
    sent: [],
    dropAcks: false,
    acked: [],
    bytes: { in: 0, out: 0 },
    closes: [],
  };
  let slept = 0;
  const now = () => Math.round(performance.now() + slept);
  const direct = createDirectHosts({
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
    } as never,
    relayUrl: relay.url,
    auth: { relayToken: () => relay.keys.sign('u1', 'ph1', { kind: 'phone' }), relayExpiresAt: () => 0 },
    open: (url: string, token: string) => faultySocket(env, () => new WebSocket(url, { headers: { authorization: `Bearer ${token}` } })),
    request: async (method: string, params: any) => {
      const { hostId, ...rest } = params;
      return method === 'machines.enroll' ? courier.enroll(hostId, 'pair1', rest, 'build-box') : courier.forget(hostId, 'pair1');
    },
    deviceName: () => 'Test phone',
    now,
    idleMs: o.idleMs,
  });
  // the most lane sockets that were ever open at once
  let most = 0;
  const sampler = setInterval(() => void (most = Math.max(most, env.sockets.filter((ws) => ws.readyState === 1).length)), 5);
  t.after(async () => {
    clearInterval(sampler);
    direct.phones.background();
    host.killApp();
    await host.stop();
    await relay.close();
  });
  // a path with the round trip of a real connection: on a loopback a session's hello can overtake the relay's `peer` event, which makes the Host drop the session it just made
  env.link.delayMs = 60;
  await direct.phones.setUp(MACHINE);
  assert.equal(direct.phones.setupState(MACHINE), 'idle');
  await waitFor(() => direct.phones.refresh(MACHINE), 'the phone to reach the Host', { timeoutMs: 45_000 });
  return {
    direct,
    env,
    app,
    host,
    path: linkHooks(env),
    halfOpen: () => env.sockets.forEach((ws) => env.silent.add(ws)),
    opened: () => env.sockets.length,
    relay,
  };
}

const hostsOf = async (rig: Awaited<ReturnType<typeof startRig>>) => {
  const ws = new WebSocket(`${rig.relay.url}?as=hostlink`, {
    headers: { authorization: `Bearer ${await rig.relay.keys.sign('u1', 'ph1', { kind: 'phone' })}` },
  });
  const heard: any[] = [];
  ws.on('message', (d) => void heard.push(JSON.parse(String(d))));
  await waitFor(() => heard.some((m) => m.t === 'hello'), 'hello');
  ws.send(JSON.stringify({ t: 'host.list', rid: 'l1' }));
  const ans = await waitFor(() => heard.find((m) => m.rid === 'l1'), 'list');
  ws.close();
  await sleep(300);
  return ans.hosts.map((h: any) => h.host) as string[];
};

test('an abandoned standalone pairing offer is revoked even when the lane was let go meanwhile', { timeout: 120_000 }, async (t) => {
  const rig = await startRig(t, { idleMs: 1500 });
  await waitFor(() => rig.env.sockets.every((ws) => ws.readyState !== 1), 'lane idle after setup', { timeoutMs: 20_000 });
  const before = await hostsOf(rig);
  const warns: string[] = [];
  const orig = console.warn;
  console.warn = (...a: unknown[]) => void warns.push(a.join(' '));
  t.after(() => void (console.warn = orig));
  const ctl = new AbortController();
  await rig.direct.phones.beginStandalonePair(ctl.signal);
  await waitFor(() => rig.env.sockets.every((ws) => ws.readyState !== 1), 'lane idle', { timeoutMs: 20_000 });
  const during = await hostsOf(rig);
  assert.equal(during.length, before.length + 1, 'offer registered');
  ctl.abort();
  await sleep(2000);
  const after = await hostsOf(rig);
  assert.equal(after.length, before.length, 'the offer is revoked on the relay');
});
