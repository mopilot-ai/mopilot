// Settings → Usage for every computer: the Mac relays each machine's Host (machines.usage), an old or offline one says so, a Mac without the method shows itself only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { act, createElement, createRoot, flush, click } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';
import { rig } from './support/remote-kit.ts';
import { ok, fail, fakeHost } from './support/remoteHostKit.ts';

const settingsPath = '../mobile/src/screens/Settings';
const { Settings } = await import(settingsPath);
const readerPath = '../mobile/src/remote/computersUsage.ts';
const { readComputersUsage } = await import(readerPath);
const { ownedRequest } = await import('../mobile/src/remote/client.ts' as string);
const require = createRequire(import.meta.url);
const { createHostPhone } = require('../electron/app/hostPhone.cjs');
const { initFlags, isEnabled } = require('../electron/platform/flags.cjs');

const at = Date.now();
const usage = (account: string) => ({
  scope: 'local',
  accounts: [
    {
      harness: 'codex',
      account,
      label: account,
      state: 'available',
      windows: [{ label: '5h', usedPercent: 20, resetsAt: null, at, stale: false }],
    },
  ],
});
const machines = {
  machines: [
    { id: 'local', name: 'Studio Mac', status: 'online', line: 'Ready', tone: 'ok', agents: [] },
    ...['box', 'old', 'broken', 'bare', 'asleep'].map((id) => ({
      id: `ssh:${id}`,
      name: id,
      status: id === 'asleep' ? 'offline' : 'online',
      line: 'Ready',
      tone: 'ok',
      agents: [],
    })),
  ],
};
const refused = (code: string, message = 'no') => Object.assign(new Error(message), { code });
const mac = (methods: string[]) => (m: string, p?: any) => {
  if (m === 'machine.hello') return { capabilities: { methods } };
  if (m === 'usage.get') return usage('Mine');
  if (m === 'machines.list') return machines;
  if (m !== 'machines.usage') return undefined;
  if (p.id === 'ssh:old') throw refused('feature_missing');
  if (p.id === 'ssh:broken') throw refused('gone', 'The Host answered badly.');
  if (p.id === 'ssh:bare') return { scope: 'local', accounts: [] };
  return usage('Box login');
};
const snap: any = {
  phase: 'online',
  selectedPair: 'p',
  generation: 1,
  pairs: [{ pairId: 'p', name: 'Studio Mac' }],
  presence: {},
  user: null,
};

let root: any, host: HTMLElement;
test.afterEach(async () => {
  if (root) await act(async () => root.unmount());
  host?.remove();
  root = undefined;
});
async function mount(handler: (m: string, p?: any) => any) {
  const s = scripted(handler, snap);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const noop = () => {};
  await act(async () =>
    root.render(
      createElement(Settings, {
        runtime: s.runtime,
        state: snap,
        busy: false,
        error: null,
        pushUi: { step: 'prompt' },
        home: noop,
        pair: noop,
        connect: noop,
        remove: noop,
        signOut: noop,
        deleteAccount: async () => {},
      }),
    ),
  );
  await flush();
  await click('Usage');
  await flush();
  return s;
}

test('every computer is listed with its accounts, or why it has none', async () => {
  await mount(mac(['usage.get', 'machines.list', 'machines.usage']));
  const text = host.textContent!;
  assert.doesNotMatch(text, /This Mac only/);
  assert.match(text, /Studio Mac/);
  assert.match(text, /box · Codex.*Box login.*80% left/);
  assert.match(text, /old.*Update this computer’s Host to see its usage\./);
  assert.match(text, /broken.*The Host answered badly\./);
  assert.match(text, /bare.*No accounts on this computer/);
  assert.match(text, /asleep.*Offline/);
});

test('a Mac without machines.usage keeps saying it shows itself only', async () => {
  await mount(mac(['usage.get']));
  assert.match(host.textContent!, /Studio Mac · This Mac only/);
  assert.doesNotMatch(host.textContent!, /box/);
});

const owned = (handler: (m: string, p?: any) => any) => ownedRequest(scripted(handler, snap).runtime, snap);
const seen = async (handler: (m: string, p?: any) => any) => {
  const published: any[] = [];
  const stop = readComputersUsage(owned(handler), true, (c: any) => published.push(c));
  for (let i = 0; i < 5; i++) await flush();
  return { published, stop };
};

test('a machine that went away between the list and the read says offline; a Mac that cannot list leaves them out', async () => {
  const gone = await seen((m, p) => {
    if (m === 'machines.usage') throw refused('offline');
    return mac(['machines.usage'])(m, p);
  });
  assert.ok(gone.published.at(-1).every((c: any) => c.state === 'offline'));
  const unlisted = await seen((m) => {
    if (m === 'machines.list') throw refused('x');
    return mac(['machines.usage'])(m);
  });
  assert.deepEqual(unlisted.published, [null]);
});

test("a machine's failure without a code, or without any error, says it failed", async () => {
  const state = async (thrown: unknown) => {
    const run = await seen((m, p) => {
      if (m === 'machines.usage' && p.id === 'ssh:box') throw thrown;
      return m === 'machines.usage' ? usage('Other') : mac(['machines.usage'])(m, p);
    });
    return run.published.at(-1).find((c: any) => c.id === 'ssh:box').state;
  };
  assert.equal(await state(new Error('plain')), 'failed');
  assert.equal(await state(undefined), 'failed');
});

test('a retired read publishes nothing more', async () => {
  for (const slow of ['machines.list', 'machines.usage', 'fail']) {
    let release!: (v: unknown) => void;
    // a held answer per case: one already released would let the next case's read through before it is retired
    const held = new Promise((r) => (release = r));
    const published: any[] = [];
    const stop = readComputersUsage(
      owned((m, p) => {
        if (m === slow) return held;
        if (slow === 'fail' && m === 'machines.list') return held.then(() => Promise.reject(refused('x')));
        return mac(['machines.usage'])(m, p);
      }),
      false,
      (c: any) => published.push(c),
    );
    // far enough for the slow request to be out
    for (let i = 0; i < 4; i++) await flush();
    const before = published.length;
    stop();
    release(slow === 'machines.list' ? machines : usage('late'));
    for (let i = 0; i < 4; i++) await flush();
    assert.equal(published.length, before, slow);
  }
});

test('the Mac relays machines.usage to the machine’s Host only with its switch on, for an account with Host', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-flags-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const flags = (on: boolean) =>
    initFlags({
      file: path.join(dir, 'flags.json'),
      url: null,
      channel: () => 'dev',
      version: '0',
      override: { 'app.phoneUsageRing': on },
    });
  t.after(() => flags(false).stop());
  const calls: any[] = [];
  const { host: facade } = fakeHost({ usage: async (...a: unknown[]) => (calls.push(a), usage('Box login')) });
  // one phone: a repeated request id would be answered from the first reply
  const phone = rig({ host: () => facade, ops: { usageGlanceOn: () => isEnabled('app.phoneUsageRing') } }).phone('p1');
  flags(false);
  fail(await phone.ask('machines.usage', { id: 'ssh:box' }), 'invalid');
  flags(true);
  assert.deepEqual(ok(await phone.ask('machines.usage', { id: 'ssh:box', refresh: true })), usage('Box login'));
  assert.deepEqual(calls, [['ssh:box', { refresh: true }]]);
});

test('Host’s facade reads a machine’s usage over a paired connection, and refuses one that is away', async () => {
  const calls: any[] = [];
  const phone = createHostPhone({
    allowed: () => true,
    watch: () => undefined,
    machines: () => ({
      list: () => ({
        machines: [
          { id: 'on', name: 'Box', status: 'online' },
          { id: 'off', name: 'Mini', status: 'offline' },
        ],
      }),
      pairedFor: async (id: string) => ({
        call: async (method: string, p: object) => {
          calls.push([id, method, p]);
          return method === 'host.hello' ? { features: ['planUsage'] } : usage('Box login');
        },
        close: () => calls.push([id, 'close']),
      }),
    }),
    projects: () => [],
  } as any);
  assert.deepEqual(await phone.usage('on', { refresh: false }), usage('Box login'));
  assert.deepEqual(
    calls.map((c) => c[1]),
    ['host.hello', 'host.usage', 'close'],
  );
  await assert.rejects(phone.usage('off', { refresh: false }), { code: 'offline' });
  const failing = (error: Error) =>
    createHostPhone({
      allowed: () => true,
      watch: () => undefined,
      machines: () => ({
        list: () => ({ machines: [{ id: 'on', name: 'Box', status: 'online' }] }),
        pairedFor: async () => Promise.reject(error),
      }),
      projects: () => [],
    } as any).usage('on', { refresh: false });
  await assert.rejects(failing(new Error('connect ECONNREFUSED /Users/x/tunnel.sock')), {
    code: 'offline',
    message: /Box isn't reachable/,
  });
  await assert.rejects(failing(Object.assign(new Error('Older.'), { code: 'feature_missing' })), { message: 'Older.' });
});

test('a computer still being read says it is checking; a failure with no words says usage is unavailable', async () => {
  const modelPath = '../mobile/src/ui/settings/usageModel.ts';
  const { computerViews } = await import(modelPath);
  const one = (over: object) =>
    computerViews([{ id: 'a', name: 'A', state: 'loading', accounts: [], error: null, ...over }], new Map(), at)[0].note;
  assert.equal(one({}), 'Checking…');
  assert.equal(one({ state: 'failed' }), 'Usage unavailable');
});

test('a client list read without a fingerprint marks no client as this one', async () => {
  const { createMachinePageCalls } = require('../electron/host/machinePageCalls.cjs');
  const calls = createMachinePageCalls({
    pairedFor: async () => ({
      call: async (m: string) =>
        m === 'host.hello'
          ? { features: ['clients'] }
          : { clients: [{ fingerprint: 'a'.repeat(64), name: 'Mac', kind: 'desktop', addedAt: 1 }] },
      close: () => {},
    }),
  });
  assert.equal((await calls.clients('ssh:box')).clients[0].self, false);
});
