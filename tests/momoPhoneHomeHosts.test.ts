// The phone's Hosts for MoMo's home: the machines it holds an enrollment with as the shared home reads them, one request on a machine's own session, and the grant only when an account is signed in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deferred } from './support/async-scenarios.ts';

const hostsPath = '../mobile/src/momoPhone/phoneHome/hosts';
const { phoneMomoHosts } = await import(hostsPath);

const rig = (account: string | null = 'acct-1', more: object = {}) => {
  const sent: [string, string, object][] = [];
  const listeners = new Set<() => void>();
  const up = new Map<string, boolean | null>([
    ['studio', true],
    ['mini', false],
    ['new', null],
  ]);
  const sessions = {
    records: () => [
      { machineId: 'studio', name: 'Studio', hostKey: 'host-studio' },
      { machineId: 'mini', name: 'Mac mini' },
      { machineId: 'new', name: 'New' },
    ],
    reachable: (id: string) => up.get(id) ?? null,
    agents: (id: string) =>
      id === 'studio'
        ? [
            { id: 'claude', label: 'Claude', state: 'ready' },
            { id: 'codex', label: 'Codex', state: 'missing' },
            { id: 'acp:x', label: 'X', state: 'signin' },
          ]
        : null,
    session: async (id: string) => ({
      request: async (method: string, params?: object) => {
        sent.push([id, method, params ?? {}]);
        return method === 'host.momoGrant' ? { granted: true } : { ok: id };
      },
    }),
  };
  const hosts = phoneMomoHosts({
    sessions,
    account: () => account,
    onChange: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)),
    ...more,
  });
  return { hosts, sent, listeners };
};

test('the machines are the ones the phone holds an enrollment with, read as the shared home reads them', () => {
  const { hosts } = rig();
  const [studio, mini, fresh] = hosts.machines();
  assert.equal(studio.id, 'studio');
  assert.equal(studio.hostId, 'host-studio');
  assert.equal(studio.hasHost, true);
  assert.equal(studio.reachable, true);
  assert.deepEqual(studio.agents, [
    { id: 'claude', name: 'Claude', installed: true, signedIn: true },
    { id: 'codex', name: 'Codex', installed: false, signedIn: false },
    { id: 'acp:x', name: 'X', installed: true, signedIn: false },
  ]);
  // a machine that was read and did not answer is not reachable; one not read yet is asked
  assert.equal(mini.reachable, false);
  assert.equal(fresh.reachable, true);
  // agents not read yet: not accused of having none
  assert.deepEqual(mini.agents, [{ id: 'claude', name: 'Claude', installed: true, signedIn: true }]);
});

test('a call is one request on that machine’s own session, and the grant names the account', async () => {
  const { hosts, sent } = rig();
  assert.deepEqual(await hosts.call('studio', 'host.momoHomeLook', {}), { ok: 'studio' });
  assert.deepEqual(await hosts.call('mini', 'host.momoStatus'), { ok: 'mini' });
  await hosts.grant('studio');
  assert.deepEqual(sent, [
    ['studio', 'host.momoHomeLook', {}],
    ['mini', 'host.momoGrant', { account: 'acct-1', features: ['momo'] }],
    ['mini', 'host.momoStatus', {}],
    ['studio', 'host.momoGrant', { account: 'acct-1', features: ['momo'] }],
  ]);
});

test('nothing is granted when nobody is signed in, and a change is passed on until stopped', async () => {
  const { hosts, sent, listeners } = rig(null);
  await hosts.grant('studio');
  assert.deepEqual(sent, []);
  let told = 0;
  const stop = hosts.onChange(() => told++);
  listeners.forEach((fn) => fn());
  stop();
  listeners.forEach((fn) => fn());
  assert.equal(told, 1);
});

test('with the account service, each grant carries the token signed for that machine’s own Host id; it is held, and a machine whose Host id is unknown is granted alone', async () => {
  const asked: string[] = [];
  const { hosts, sent } = rig('acct-1', {
    entitlement: async (hostId: string) => (asked.push(hostId), { entitlement: `tok-${hostId}`, expiresAt: 10 * 86_400_000 }),
    now: () => 0,
  });
  await hosts.grant('studio');
  await hosts.grant('studio');
  await hosts.grant('mini');
  assert.deepEqual(asked, ['host-studio'], 'held, and nothing fetched for a Host the phone has no id for');
  assert.deepEqual(sent, [
    ['studio', 'host.momoGrant', { account: 'acct-1', features: ['momo'], entitlement: 'tok-host-studio' }],
    ['studio', 'host.momoGrant', { account: 'acct-1', features: ['momo'], entitlement: 'tok-host-studio' }],
    ['mini', 'host.momoGrant', { account: 'acct-1', features: ['momo'] }],
  ]);
  // the service refuses and nothing is held: the grant goes alone, and the Host says why
  const down = rig('acct-1', { entitlement: async () => Promise.reject(new Error('HTTP 503')) });
  await down.hosts.grant('studio');
  assert.deepEqual(down.sent, [['studio', 'host.momoGrant', { account: 'acct-1', features: ['momo'] }]]);
});

test('an entitlement or direct session that completes after the account leaves sends nothing', async () => {
  let user: string | null = 'acct-1';
  const sent: string[] = [];
  let finishSession = () => {};
  const { hosts } = rig('acct-1', {
    account: () => user,
    entitlement: async () => {
      await Promise.resolve();
      return { entitlement: 'tok', expiresAt: 10 * 86_400_000 };
    },
    sessions: {
      records: () => [{ machineId: 'studio', hostKey: 'host-studio' }],
      session: async () => {
        await new Promise<void>((resolve) => (finishSession = resolve));
        return { request: async (method: string) => void sent.push(method) };
      },
    },
  });
  const grant = hosts.grant('studio');
  user = null;
  await assert.rejects(grant, /another computer/);
  await assert.rejects(hosts.call('studio', 'host.momoStatus'));
  user = 'acct-2';
  const status = hosts.call('studio', 'host.momoStatus');
  user = null;
  finishSession();
  await assert.rejects(status);
  assert.deepEqual(sent, []);
});

test('a granted Host does not reveal MoMo data until it accepts this phone account', async () => {
  const sent: string[] = [];
  const { hosts } = rig('other-account', {
    sessions: {
      records: () => [{ machineId: 'studio', hostKey: 'host-studio', pairId: 'direct-studio' }],
      session: async () => ({
        request: async (method: string) => {
          sent.push(method);
          if (method === 'host.momoGrant') throw new Error('Host refused this account');
          return { holds: 'home', grantLive: true };
        },
      }),
    },
  });
  await hosts.call('studio', 'host.momoHomeLook');
  const reads = await Promise.allSettled([hosts.call('studio', 'host.momoStatus'), hosts.call('studio', 'host.momoRows')]);
  assert.deepEqual(
    reads.map((r) => r.status),
    ['rejected', 'rejected'],
  );
  assert.deepEqual(sent, ['host.momoHomeLook', 'host.momoGrant']);
});

test('a direct read cannot publish after its pairing is replaced, and the replacement needs its own grant', async () => {
  let pairId = 'old';
  const reading = deferred<void>();
  const oldReply = deferred<{ home: string }>();
  const seen: string[] = [];
  const { hosts } = rig('acct-1', {
    sessions: {
      records: () => [{ machineId: 'studio', hostKey: 'host-studio', pairId }],
      session: async () => {
        const route = pairId;
        return {
          request: async (method: string) => {
            seen.push(`${route}:${method}`);
            if (method === 'host.momoGrant') return { granted: true };
            if (route === 'new') return { home: 'new owner' };
            reading.resolve();
            return oldReply.promise;
          },
        };
      },
    },
  });
  const old = hosts.call('studio', 'host.momoStatus');
  await reading.promise;
  pairId = 'new';
  assert.deepEqual(await hosts.call('studio', 'host.momoStatus'), { home: 'new owner' });
  assert.deepEqual(await hosts.call('studio', 'host.momoRows'), { home: 'new owner' });
  oldReply.resolve({ home: 'retired owner' });
  await assert.rejects(old, /another computer/);
  assert.deepEqual(seen, ['old:host.momoGrant', 'old:host.momoStatus', 'new:host.momoGrant', 'new:host.momoStatus', 'new:host.momoRows']);
});

test('a grant reply without explicit acceptance cannot allow sensitive reads and can be retried', async () => {
  const sent: string[] = [];
  let accepted = false;
  const { hosts } = rig('acct-1', {
    sessions: {
      records: () => [{ machineId: 'studio', hostKey: 'host-studio' }],
      session: async () => ({
        request: async (method: string) => {
          sent.push(method);
          return method === 'host.momoGrant' ? (accepted ? { granted: true } : null) : { rows: [] };
        },
      }),
    },
  });
  await assert.rejects(hosts.call('studio', 'host.momoRows'), /reachable/i);
  accepted = true;
  assert.deepEqual(await hosts.call('studio', 'host.momoRows'), { rows: [] });
  assert.deepEqual(sent, ['host.momoGrant', 'host.momoGrant', 'host.momoRows']);
});

test('a pending session cannot dispatch a read once its enrollment is replaced', async () => {
  const session = deferred<{ request: () => Promise<never> }>();
  let pairId = 'old';
  const { hosts } = rig('acct-1', {
    sessions: {
      records: () => [{ machineId: 'studio', hostKey: 'host-studio', pairId }],
      session: () => session.promise,
    },
  });
  const read = hosts.call('studio', 'host.momoHomeLook');
  pairId = 'new';
  session.resolve({ request: async () => assert.fail('the retired session must never dispatch the read') });
  await assert.rejects(read, /another computer/);
});

test('a retired grant cannot be kept when pairing changes between its reply and proof publication', async () => {
  const started = deferred<void>();
  const reply = deferred<{ granted: true }>();
  let pairId = 'old';
  const asked: string[] = [];
  const { hosts } = rig('acct-1', {
    sessions: {
      records: () => [{ machineId: 'studio', hostKey: 'host-studio', pairId }],
      session: async () => ({
        request: (method: string) => {
          asked.push(`${pairId}:${method}`);
          assert.equal(method, 'host.momoGrant');
          if (pairId === 'new') return Promise.resolve({ granted: true });
          started.resolve();
          return reply.promise;
        },
      }),
    },
  });
  const granting = hosts.grant('studio');
  await started.promise;
  reply.resolve({ granted: true });
  queueMicrotask(() => {
    pairId = 'new';
  });
  await assert.rejects(granting, /another computer/);
  await hosts.grant('studio', { force: false });
  await hosts.grant('studio', { force: false });
  assert.deepEqual(asked, ['old:host.momoGrant', 'new:host.momoGrant']);
});
