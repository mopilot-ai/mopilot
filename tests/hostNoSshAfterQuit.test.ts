// After the app has quit its tunnels (electron/host/sshTunnel.cjs `end`) nothing starts ssh again: not a Host asked for, not a lease on a tunnel someone kept, not a request that was under way when the service was disposed; losing Host access still lets a later grant start tunnels.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { hostWorld, tick } from './support/host-wire-kit.ts';
import { keySafe } from './support/hostKeySafe.ts';
import { waitFor } from './support/waitFor.ts';
const require = createRequire(import.meta.url);
const { createTunnelPool } = require('../electron/host/sshTunnel.cjs');
const { createMachines } = require('../electron/host/machines.cjs');
const { createMachineCall } = require('../electron/host/machineCall.cjs');
const { createRegistry } = require('../electron/host/registry.cjs');
const { processEnds } = require('../electron/platform/endsWithProcess.cjs');
const { routeChannel } = require('../electron/host/localHost.cjs');
const { createPortForwards } = require('../electron/host/portForward.cjs');

const target = { destination: 'box-a', remoteSocket: '/run/host.sock' };
const poolOf = (w: ReturnType<typeof hostWorld>, o: object = {}) =>
  createTunnelPool({ dir: w.dir, connect: w.net.connect, allowed: () => true, watch: () => undefined, ...o });

test('after end() a Host asked for is refused and no ssh starts', async (t) => {
  const w = hostWorld(t);
  const pool = poolOf(w);
  const a = pool.get(target);
  const lease = a.acquire();
  await tick();
  assert.equal(w.children.length, 1);
  pool.end();
  assert.equal(a.leases, 0);
  assert.equal(a.state, 'offline');
  assert.throws(
    () => pool.get(target),
    (e: any) => /closing/.test(e.message) && e.code === 'host_unreachable',
  );
  assert.throws(() => pool.get({ ...target, destination: 'box-b' }), /closing/);
  lease.release();
  assert.equal(w.children.length, 1, 'no second ssh');
});

test('after end() a tunnel someone kept settles a new lease as not reached and starts no ssh, and no retry timer survives', async (t) => {
  const w = hostWorld(t);
  w.net.mode = 'refuse';
  const pool = poolOf(w);
  const a = pool.get(target);
  const held = a.acquire();
  await tick();
  w.clock.advance(1000);
  pool.end();
  const n = w.children.length;
  const late = a.acquire();
  assert.equal(await late.ready, false, 'settled at once');
  assert.equal(a.state, 'offline');
  assert.equal(w.children.length, n);
  late.release();
  held.release();
  a.fail('late');
  w.clock.advance(60_000);
  await tick();
  assert.equal(w.children.length, n, 'a timer that was pending never starts ssh');
  assert.equal(a.leases, 0);
});

test('end() on a tunnel is final even when it was never started, and ending twice is harmless', async (t) => {
  const w = hostWorld(t);
  const tun = w.tunnel();
  tun.end();
  tun.end();
  const lease = tun.acquire();
  assert.equal(await lease.ready, false);
  assert.equal(w.children.length, 0);
});

test('losing Host access still lets a later grant start tunnels (closeAll is not the end)', async (t) => {
  const w = hostWorld(t);
  const pool = poolOf(w);
  const a = pool.get(target);
  a.acquire();
  await tick();
  pool.closeAll();
  assert.equal(w.children.length, 1);
  const again = pool.get(target);
  const lease = again.acquire();
  await tick();
  assert.equal(await lease.ready, true);
  assert.equal(w.children.length, 2);
  // a tunnel closed by lost access (not ended) can be leased again, and a holder's late release does not count against the new lease
  const old = again.acquire();
  again.close();
  const third = again.acquire();
  old.release();
  assert.equal(again.leases, 1);
  await tick();
  assert.equal(await third.ready, true);
  third.release();
  assert.equal(again.leases, 0);
  assert.equal(again.state, 'offline');
});

test('the lease of a machine call after the quit is a host_unreachable refusal, not an ssh', async (t) => {
  const w = hostWorld(t);
  const pool = poolOf(w);
  pool.end();
  const { lease } = createMachineCall({
    pool,
    targetOf: (r: any) => ({ destination: r.address, remoteSocket: r.socketPath }),
    relay: null,
    connect: w.net.connect,
  });
  await assert.rejects(lease({ address: 'box-a', socketPath: '/run/host.sock' }), (e: any) => e.code === 'host_unreachable');
  assert.equal(w.children.length, 0);
});

test('a request under way when the machines service is disposed starts no ssh when it goes on', async (t) => {
  const w = hostWorld(t);
  w.net.handlers['host.challenge'] = () => ({ nonce: 'n-1', hostId: 'ab'.repeat(16) });
  w.net.hold.add('host.challenge');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'machines-quit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const registry = createRegistry({ file: path.join(dir, 'r.json'), status: async () => ({ harnesses: [], capabilities: {} }) });
  registry.add({ id: 'ssh:box', name: 'box', address: 'me@box', socketPath: '/h/host.sock' });
  const m = createMachines({
    safeStorage: keySafe,
    dir,
    allowed: () => true,
    watch: () => undefined,
    registry,
    installer: {},
    pool: poolOf(w),
    connect: w.net.connect,
  });
  const pairing = m.pair('ssh:box', 'abcd-efgh-jkmn').catch(() => undefined);
  const socket = await waitFor(
    () => w.net.sockets.find((s) => s.written.some((x: any) => x.method === 'host.challenge')),
    'the pairing asks the Host for its challenge',
  );
  assert.equal(w.children.length, 1);
  m.dispose();
  // the Host's answer arrives after the quit: the pairing goes on to its next request
  socket.feed({ id: socket.written.find((x: any) => x.method === 'host.challenge').id, result: { nonce: 'n-1', hostId: 'ab'.repeat(16) } });
  await pairing;
  for (let i = 0; i < 30; i++) await tick();
  assert.equal(w.children.length, 1, 'no ssh after dispose');
});

test('the relay pool ends with the app: a path tunnel someone kept settles a new lease at once, and the SSH pool starts nothing', async (t) => {
  const { createRelayPaths } = require('../electron/host/relayPaths.cjs');
  const w = hostWorld(t);
  const ssh = poolOf(w);
  const paths = createRelayPaths({ dir: w.dir, url: () => null, getToken: async () => null, safeStorage: keySafe });
  t.after(() => paths.dispose());
  const pool = paths.pool(ssh, w.dir);
  const kept = pool.get(target);
  const first = kept.acquire();
  await tick();
  assert.equal(w.children.length, 1);
  pool.end();
  first.release();
  const late = kept.acquire();
  assert.equal(await late.ready, false, 'settled at once');
  assert.equal(w.children.length, 1);
  assert.throws(() => pool.get(target), /closing/);
  // the same pool, closed by lost access instead, goes on working
  const other = paths.pool(poolOf(w), w.dir);
  const lease = other.get({ ...target, destination: 'box-c' }).acquire();
  await tick();
  other.closeAll();
  assert.equal(await lease.ready, true, 'it was online before access went');
});

test('a command or a port forward asked for after dispose starts nothing', async (t) => {
  const w = hostWorld(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'machines-quit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const registry = createRegistry({ file: path.join(dir, 'r.json'), status: async () => ({ harnesses: [], capabilities: {} }) });
  registry.add({ id: 'ssh:box', name: 'box', address: 'me@box', socketPath: '/h/host.sock' });
  const ran: string[] = [];
  let m: any;
  m = createMachines({
    safeStorage: keySafe,
    dir,
    allowed: () => true,
    watch: () => undefined,
    registry,
    pool: poolOf(w),
    // the app quits while an install is on its first step
    channel: async (_d: string, command: string) => (ran.push(command), m.dispose(), { code: 0, stdout: '', stderr: '' }),
    connect: w.net.connect,
  });
  const added = await m.add('me@other');
  assert.equal(added.ok, false);
  assert.equal(ran.length, 1, 'the next step of the install did not reach ssh');
  await assert.rejects(m.add('me@again'), (e: any) => e.code === 'host_unreachable' && /closing/.test(e.message));
  assert.throws(
    () => m.forwardPort('ssh:box', 3000),
    (e: any) => e.code === 'host_unreachable' && /closing/.test(e.message),
  );
  assert.throws(
    () => m.pairedFor('ssh:box'),
    (e: any) => e.code === 'host_unreachable' && /closing/.test(e.message),
  );
  assert.equal(w.children.length, 0);
});

test('an ssh running when the process ends without a quit (app.exit at the quit deadline) is killed, and so is one a request starts after that', async (t) => {
  t.after(() => processEnds(false));
  const w = hostWorld(t);
  const pool = poolOf(w);
  const forwards = createPortForwards({
    pickPort: async () => 4000,
    connect: () => new (require('node:events').EventEmitter)() as any,
    timeoutMs: 1,
  });
  const lease = pool.get(target).acquire();
  await tick();
  assert.equal(w.children.length, 1);
  void Promise.resolve(forwards.forward({ machine: 'm', destination: 'me@box', remotePort: 3000 })).catch(() => undefined);
  await tick();
  await tick();
  const all = [...w.children];
  processEnds();
  assert.equal(all.length, 2, 'the tunnel and the port forward');
  assert.ok(
    all.every((c) => c.killed.includes('SIGKILL')),
    'every ssh got SIGKILL',
  );
  // the main loop still turns after the exit event: the request that lost its tunnel asks for it again
  lease.release();
  pool.get(target).acquire();
  await tick();
  assert.equal(w.children.length, 3, 'an ssh started');
  assert.equal(w.children[2].killed[0], 'SIGKILL', 'and ended at once');
});

test('a command channel that is closed answers at once and starts nothing; an open one routes as before', async () => {
  const calls: string[] = [];
  const remote = async () => (calls.push('remote'), { code: 0, stdout: 'r', stderr: '' });
  const local = async () => (calls.push('local'), { code: 0, stdout: 'l', stderr: '' });
  let closed = false;
  const channel = routeChannel(remote, local, () => closed);
  assert.equal((await channel('me@box', 'x')).stdout, 'r');
  closed = true;
  assert.deepEqual(await channel('me@box', 'x'), { code: -1, stdout: '', stderr: 'The app is closing.' });
  assert.deepEqual(calls, ['remote']);
});

test('the relay pool ends over an SSH pool that has no end of its own', async (t) => {
  const { createRelayPaths } = require('../electron/host/relayPaths.cjs');
  const w = hostWorld(t);
  const paths = createRelayPaths({ dir: w.dir, url: () => null, getToken: async () => null, safeStorage: keySafe });
  t.after(() => paths.dispose());
  const pool = paths.pool({ get: () => w.tunnel() }, w.dir);
  pool.get(target);
  assert.doesNotThrow(() => pool.end());
});

test('a path tunnel closed by lost access: a lease taken before the close releases late, and the next lease still syncs', async (t) => {
  const { createPathTunnel } = require('../electron/host/pathTunnel.cjs');
  const w = hostWorld(t);
  const ssh = w.tunnel();
  const path1 = createPathTunnel({ ssh });
  const old = path1.acquire();
  await tick();
  path1.close();
  old.release();
  assert.equal(path1.leases, 0, 'a late release does not go below zero');
  const next = path1.acquire();
  await tick();
  assert.equal(await next.ready, true, 'the next lease brings the path up');
  assert.equal(ssh.leases, 1);
  assert.equal(w.children.length, 2);
});
