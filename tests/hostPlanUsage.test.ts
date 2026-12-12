// A Host's plan usage (host/src/planUsage.mjs, `host.usage`): each Claude Code login through its harness's schedule, Codex's one sign-in through its app-server, the basic harnesses with a reader, and who may ask.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { useFakeClock } from './support/ports/clock.ts';
import { createHostPlanUsage } from '../host/src/planUsage.mjs';
import { createHostFamilies } from '../host/src/hostFamilies.mjs';
import planUsageMethod from '../host/src/methods/planUsage.mjs';
import planUsageWire from '../shared/host/methods/planUsage.mjs';
import { offeredFeatures } from '../host/src/offeredFeatures.mjs';

const require = createRequire(import.meta.url);
const { READ_WAIT_MS } = require('../electron/harness/planUsage/projection.cjs');
const NOW = Date.UTC(2026, 11, 4, 12);
const flush = () => new Promise((r) => setImmediate(r));

const login = (over: object = {}) => ({ id: 'default', label: 'me@x.com', state: 'ok', billing: 'subscription', active: true, ...over });
const limits = {
  rateLimits: { primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: NOW / 1000 + 3600 }, secondary: null },
};

function world(over: Record<string, any> = {}) {
  const asked: unknown[][] = [];
  const claudeApi: any = {
    bin: () => '/bin/claude',
    readLogin: async () => {},
    logins: () => [
      login(),
      login({ id: 'out', state: 'signedOut', active: false }),
      login({ id: 'key', billing: 'apiKey', active: false }),
    ],
    claude: {
      findBinary: async (bin: string) => bin,
      identity: {
        readUsageResult: async (...a: unknown[]) => (
          asked.push(a), { state: 'success', text: 'Current session: 62% used', measuredAt: NOW, live: null }
        ),
      },
    },
  };
  const codexApi: any = {
    check: async () => {},
    codex: { request: async (method: string) => (asked.push([method]), limits) },
  };
  const read = createHostPlanUsage({
    claude: { running: () => claudeApi },
    codex: { running: () => codexApi },
    leases: null,
    signedIn: { get: () => false },
    dataDir: '/nowhere',
    env: {},
    which: () => '/bin/codex',
    list: () => [],
    ...over,
  });
  const rows = async (refresh = false) => (await read({ refresh })).accounts as any[];
  return { rows, read, asked, claudeApi, codexApi };
}

test("each Claude Code login and Codex's sign-in are read, with windows and no credential", async (t) => {
  useFakeClock(t, NOW);
  const w = world();
  const reply = await w.read({ refresh: false });
  assert.equal(reply.scope, 'local');
  const rows = reply.accounts as any[];
  assert.deepEqual(
    rows.map((r) => [r.harness, r.account, r.state]),
    [
      ['claude', 'default', 'available'],
      ['claude', 'out', 'signin'],
      ['claude', 'key', 'unsupported'],
      ['codex', 'default', 'available'],
    ],
  );
  assert.equal(rows[0].windows[0].usedPercent, 62);
  assert.deepEqual([rows[3].windows[0].label, rows[3].windows[0].usedPercent, rows[3].windows[0].at], ['5h', 42, NOW]);
  assert.deepEqual(
    w.asked.find((a) => a[0] === 'default'),
    ['default', 'surface', '/bin/claude'],
  );
  await w.rows(true);
  assert.ok(w.asked.some((a) => a[1] === 'now'));
});

test('a Claude read that fails, is retired or takes too long is unavailable, never a fresh figure', async (t) => {
  const clock = useFakeClock(t, NOW);
  const w = world({ codex: { running: () => null } });
  w.claudeApi.logins = () => [login()];
  for (const answer of [async () => ({ state: 'retired' }), async () => Promise.reject(new Error('x'))]) {
    w.claudeApi.claude.identity.readUsageResult = answer;
    assert.equal((await w.rows())[0].state, 'unavailable');
  }
  w.claudeApi.claude.identity.readUsageResult = () => new Promise(() => {});
  const pending = w.rows();
  await flush();
  clock.advance(READ_WAIT_MS);
  assert.deepEqual((await pending)[0].windows, []);
});

test('before the families are built, or without Codex installed, there is nothing to say of them', async (t) => {
  useFakeClock(t, NOW);
  assert.deepEqual(await world({ claude: { running: () => null }, codex: { running: () => null } }).rows(), []);
  assert.deepEqual(await world({ claude: { running: () => null }, which: () => null }).rows(), []);
});

test('Codex on a lent key or lease has no plan of this machine; signed out says sign in; a read with no windows is unavailable and kept ones age', async (t) => {
  const clock = useFakeClock(t, NOW);
  const only = (over: object) => world({ claude: { running: () => null }, ...over });
  assert.equal((await only({ leases: { has: () => true } }).rows())[0].state, 'unsupported');
  const out = only({ leases: { has: () => false } });
  out.codexApi.check = async () => Promise.reject(Object.assign(new Error('out'), { code: 'harness_not_configured' }));
  assert.deepEqual([(await out.rows())[0].state, (await out.rows(true))[0].status], ['signin', 'signedOut']);
  const empty = only({});
  empty.codexApi.codex.request = async () => ({});
  assert.equal((await empty.rows())[0].state, 'unavailable');
  const w = only({});
  w.codexApi.codex.request = async () => ({ rateLimitsByLimitId: { codex: limits.rateLimits } });
  assert.equal((await w.rows())[0].windows[0].usedPercent, 42);
  w.codexApi.codex.request = async () => Promise.reject(new Error('offline'));
  clock.advance(60 * 60_000);
  const kept = (await w.rows(true))[0];
  assert.deepEqual([kept.state, kept.windows[0].stale], ['available', true]);
});

test('a signed-in basic harness with a reader is listed by its name', async (t) => {
  useFakeClock(t, NOW);
  const service = {
    readable: () => ['kimi'],
    refresh: async () => ({ windows: [{ label: 'Daily', usedPercent: 5, resetsAt: null }], at: NOW }),
    payload: () => ({ usage: {} }),
  };
  const w = world({ claude: { running: () => null }, codex: { running: () => null }, service });
  const [row] = await w.rows();
  assert.deepEqual([row.harness, row.account, row.state, row.windows[0].label], ['acp', 'kimi', 'available', 'Daily']);
  assert.ok(row.label.length > 0);
});

test("the reader service sees only the installed, signed-in harnesses of this machine, with this Host's environment", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'host-usage-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const w = world({
    claude: { running: () => null },
    codex: { running: () => null },
    dataDir: dir,
    env: { GROK_HOME: dir },
    home: dir,
    signedIn: { get: (id: string) => id !== 'out' },
    list: () => [
      { id: 'grok', bin: '/bin/grok' },
      { id: 'out', bin: '/bin/out' },
      { id: 'kimi', bin: null },
      { id: 'unheard-of', bin: '/bin/x' },
    ],
  });
  assert.deepEqual(
    (await w.rows()).map((r) => r.account),
    ['grok'],
  );
});

test('host.usage is a paired read: a desktop or the CLI may ask, a phone or a Host without a reader may not', async () => {
  const wire = planUsageWire();
  assert.deepEqual(wire.features, ['planUsage']);
  assert.deepEqual(wire.methods['host.usage'].parse({ refresh: 'yes' }), { refresh: false });
  assert.deepEqual(wire.methods['host.usage'].parse({ refresh: true }), { refresh: true });
  const { handlers } = planUsageMethod({ planUsage: async (p: object) => p });
  assert.deepEqual(await handlers['host.usage']({ refresh: true }, 'desktop'), { refresh: true });
  assert.deepEqual(await handlers['host.usage']({ refresh: false }, 'cli'), { refresh: false });
  assert.throws(() => handlers['host.usage']({ refresh: false }, 'phone'), { code: 'forbidden' });
  assert.throws(() => planUsageMethod({}).handlers['host.usage']({ refresh: false }, 'desktop'), /reads no plan usage/);
  assert.deepEqual(offeredFeatures(['planUsage'], { dataDir: '/d' }), []);
  assert.deepEqual(offeredFeatures(['planUsage'], { dataDir: '/d', planUsage: () => {} }), ['planUsage']);
});

test("a serving Host's families come with the one usage read across them", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'host-families-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const made = createHostFamilies({ env: { PATH: '' }, paths: { dataDir: dir }, signedIn: { get: () => false } } as any);
  assert.equal(made.claude.running(), null);
  assert.deepEqual(await made.planUsage({ refresh: false }), { scope: 'local', accounts: [] });
});

test('a Codex read slower than the wait is kept for the next one; a sign-in or sign-out drops what was read before', async (t) => {
  const clock = useFakeClock(t, NOW);
  const forgot: string[] = [];
  const service = { readable: () => [], payload: () => ({ usage: {} }), forget: (id: string) => forgot.push(id) };
  const w = world({ claude: { running: () => null }, service });
  let answer!: (v: unknown) => void;
  w.codexApi.codex.request = () => new Promise((r) => (answer = r));
  const slow = w.read({ refresh: false });
  await flush();
  clock.advance(READ_WAIT_MS);
  assert.equal(((await slow).accounts[0] as any).state, 'unavailable');
  answer(limits);
  await flush();
  assert.equal((await w.rows())[0].state, 'available');
  // signed out: the old figures go, and the next read asks again at once
  w.codexApi.check = async () => Promise.reject(Object.assign(new Error('out'), { code: 'harness_not_configured' }));
  (w.read as any).signedOut('codex');
  assert.equal((await w.rows())[0].state, 'signin');
  w.codexApi.check = async () => {};
  w.codexApi.codex.request = async () => limits;
  (w.read as any).signedIn('codex');
  assert.equal((await w.rows())[0].state, 'available');
  (w.read as any).signedIn('kimi');
  assert.deepEqual(forgot, ['kimi']);
  // an answer that lands after a sign-out is another login's, and is dropped
  for (const late of [
    (): unknown => answer(limits),
    () => answer(Promise.reject(Object.assign(new Error('x'), { code: 'harness_not_configured' }))),
  ]) {
    (w.read as any).signedOut('codex');
    w.codexApi.codex.request = () => new Promise((r) => (answer = r));
    const pending = w.read({ refresh: false });
    await flush();
    (w.read as any).signedOut('codex');
    late();
    await pending;
    w.codexApi.codex.request = async () => ({});
    assert.equal((await w.rows())[0].state, 'unavailable');
  }
});

test('a Host without Claude Code lists no Claude login, and one source failing leaves the others', async (t) => {
  useFakeClock(t, NOW);
  const none = world({ codex: { running: () => null } });
  none.claudeApi.claude.findBinary = async () => null;
  assert.deepEqual(await none.rows(), []);
  const broken = {
    readable: () => {
      throw new Error('harnesses.json: unexpected token near "SECRET"');
    },
    payload: () => ({ usage: {} }),
  };
  const w = world({ codex: { running: () => null }, service: broken });
  assert.deepEqual(
    (await w.rows()).map((r) => r.harness),
    ['claude', 'claude', 'claude'],
  );
});

test('a read still running when the harness signs in or out writes nothing, and Codex is asked with a time limit', async (t) => {
  useFakeClock(t, NOW);
  const { BasicUsageService } = require('../electron/harness/planUsage/index.cjs');
  let finish!: (v: unknown) => void;
  const s = new BasicUsageService({
    list: () => [{ id: 'kimi', state: 'admitted' }],
    env: () => ({}),
    home: '/',
    fetch: async () => null,
    run: async () => null,
    readers: () => ({ read: () => new Promise((r) => (finish = r)) }),
  });
  const pending = s.refresh('kimi', 'now');
  await flush();
  s.forget('kimi');
  finish({ state: 'success', windows: [{ label: 'Daily', usedPercent: 1, resetsAt: null }] });
  await pending;
  assert.equal(s.entries.size, 0);
  const asked: unknown[] = [];
  const w = world({ claude: { running: () => null } });
  w.codexApi.codex.request = async (...a: unknown[]) => (asked.push(a[2]), limits);
  await w.rows();
  assert.deepEqual(asked, [{ timeoutMs: 30_000 }]);
});

test('the reader service forgets a login that changed', () => {
  const { BasicUsageService } = require('../electron/harness/planUsage/index.cjs');
  const s = new BasicUsageService({ list: () => [], env: () => ({}), home: '/', fetch: async () => null, run: async () => null });
  s.entries.set('kimi', { windows: [] });
  s.forget('kimi');
  assert.equal(s.entries.size, 0);
});
