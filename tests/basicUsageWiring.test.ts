// The basic tier's plan usage composition (electron/app/basicUsage.cjs): quiet CLI runs with their output and timeout,
// the service with the login shell's environment and Electron's fetch, its changes sent to every window, and the
// controller's turn ends: use, and a limit with the reset its words named.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const fetched: unknown[][] = [];
mock.module('electron', {
  namedExports: {
    net: { fetch: async (url: string, init: unknown) => (fetched.push([url, init]), 'answer') },
    safeStorage: { isEncryptionAvailable: () => false },
  },
});
const require = createRequire(import.meta.url);
const { openBasicUsage, attachBasicUsage, runQuiet } = require('../electron/app/basicUsage.cjs');
const { createIdentity } = require('../electron/app/identity.cjs');
const { installClock } = require('../electron/platform/ports/clock.cjs');

test('a quiet run keeps its output up to a cap, its exit code, and whether its timeout stopped it', async () => {
  let seen: any;
  const spawn = (argv: string[], o: any, on: any) => {
    seen = { argv, o };
    on.onData('a'.repeat(40_000));
    on.onData('b'.repeat(40_000));
    on.onData('c');
    on.onExit({ exitCode: 0 });
    return { kill: () => undefined };
  };
  const r = await runQuiet(['/bin/muse', 'usage'], { env: { A: '1' }, timeoutMs: 6000 }, spawn);
  assert.equal(r.code, 0);
  assert.equal(r.timedOut, false);
  assert.equal(r.output.length, 64 * 1024);
  assert.deepEqual(seen.argv, ['/bin/muse', 'usage']);
  assert.deepEqual([seen.o.env, seen.o.timeoutMs, typeof seen.o.cwd], [{ A: '1' }, 6000, 'string']);
  const stopped = await runQuiet(['x'], { env: {}, timeoutMs: 1 }, (_a: string[], _o: unknown, on: any) => {
    on.onStopping();
    on.onExit({ exitCode: null });
  });
  assert.deepEqual(stopped, { code: null, output: '', timedOut: true });
});

test('a real quiet run of a command', async () => {
  const r = await runQuiet([process.execPath, '-e', 'process.stdout.write("hi")'], { env: { ...process.env }, timeoutMs: 20_000 });
  assert.deepEqual([r.code, r.output.includes('hi'), r.timedOut], [0, true, false]);
});

test("the service reads the admission list and the login shell's environment, fetches through Electron, and tells every window", async (t) => {
  const timers: any[] = [];
  const previous = installClock({
    now: Date.now,
    setInterval: (fn: () => void) => (timers.push(fn), { unref() {} }),
    clearInterval: () => undefined,
  });
  t.after(() => installClock(previous));
  const sent: unknown[][] = [];
  let told = 0;
  const live = { acpAdmission: { list: () => [{ id: 'grok', state: 'admitted' }] }, menuStatus: { usageChanged: () => told++ } };
  const service = openBasicUsage({
    live,
    shellEnv: { childEnv: () => ({ GROK_HOME: '/nowhere' }) },
    broadcastAll: (c: string, p: unknown) => sent.push([c, p]),
  });
  t.after(() => service.stop());
  assert.equal(timers.length, 1);
  assert.deepEqual(service.readable(), ['grok']);
  await service.refresh('grok', 'now');
  assert.deepEqual(sent[0][0], 'acp:usage');
  assert.equal(told, 1, 'the menu-bar item hears the news');
  assert.equal((sent[0][1] as any).usage.grok.fetchState, 'unavailable');
  assert.equal(await service.o.fetch('https://u', { a: 1 }), 'answer');
  assert.deepEqual(fetched, [['https://u', { a: 1 }]]);
  assert.equal(service.o.env().GROK_HOME, '/nowhere');
  // with no admission yet there is nothing to read
  const empty = openBasicUsage({ live: {}, shellEnv: { childEnv: () => ({}) }, broadcastAll: () => undefined, fetch: async () => null });
  t.after(() => empty.stop());
  assert.deepEqual(empty.readable(), []);
  // with the sessions open, the controller's turn ends reach it
  const controller: any = { ref: () => ({ kind: 'acp:grok' }) };
  const wired = openBasicUsage({
    live: { ...live, controller },
    shellEnv: { childEnv: () => ({}) },
    broadcastAll: () => undefined,
    fetch: async () => null,
  });
  t.after(() => wired.stop());
  controller.onLimit('c', { resetsAt: Date.now() + 60_000 });
  assert.equal(typeof wired.entries.get('grok')?.limitedUntil, 'number');
});

test('a finished turn on a basic harness counts as use and reads it; a limit passes its reset; other chats are left alone', async () => {
  const quiet = mock.method(console, 'warn', () => undefined);
  const kinds: Record<string, string> = { a: 'acp:kimi', b: 'codex', c: 'acp:grok' };
  const prior: unknown[] = [];
  const controller: any = {
    ref: (id: string) => {
      if (!kinds[id]) throw new Error('no chat');
      return { kind: kinds[id] };
    },
    onLimit: (...a: unknown[]) => prior.push(['limit', ...a]),
    onFinished: (e: unknown) => prior.push(['finished', e]),
  };
  const calls: unknown[][] = [];
  const service: any = {
    limited: (...a: unknown[]) => calls.push(['limited', ...a]),
    used: (id: string) => calls.push(['used', id]),
    refresh: (id: string, why: string) => (
      calls.push(['refresh', id, why]), id === 'grok' ? Promise.reject(new Error('x')) : Promise.resolve(null)
    ),
  };
  attachBasicUsage(controller, service);
  controller.onLimit('a', { resetsAt: 123 });
  controller.onLimit('a');
  controller.onLimit('b', { resetsAt: 1 });
  controller.onLimit('missing');
  controller.onFinished({ chatId: 'a' });
  controller.onFinished({ chatId: 'b' });
  controller.onFinished({ chatId: 'c' });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls, [
    ['limited', 'kimi', 123],
    ['limited', 'kimi', undefined],
    ['used', 'kimi'],
    ['refresh', 'kimi', 'background'],
    ['used', 'grok'],
    ['refresh', 'grok', 'background'],
  ]);
  // the hooks before it still run
  assert.equal(prior.length, 7);
  quiet.mock.restore();
});

test("the identity registry's ACP driver reads each basic harness's plan usage through main's live service", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'basic-usage-identity-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const live: any = { acpAdmission: { list: () => [{ id: 'kimi', label: 'Kimi Code', state: 'admitted' }] } };
  const signIns = createIdentity({
    app: { getPath: () => dir, isPackaged: true, getVersion: () => '0.0.0' },
    shell: { openExternal: () => undefined },
    claude: { identity: {}, setGatewayKeyProvider: () => undefined, setGatewayCapsProvider: () => undefined },
    readState: () => ({}),
    STATE_FILE: () => path.join(dir, 'state.json'),
    patchPrefsSync: () => undefined,
    appWindows: { broadcastAll: () => undefined },
    live,
  });
  signIns.openMoPilot();
  // before basicUsage opens, the driver reports unknown remaining capacity
  assert.equal(signIns.identity.instances('acp')[0].left, null);
  assert.equal(signIns.identity.instances('acp')[0].limited, false);
  // once basicUsage is wired, its instanceFields feed the registry
  live.basicUsage = { instanceFields: (id: string) => ({ left: id === 'kimi' ? 42 : null, limited: false }) };
  assert.equal(signIns.identity.instances('acp')[0].left, 42);
  assert.equal(signIns.identity.instances('acp')[0].limited, false);
  // and when it was read
  live.basicUsage.readAt = () => 77;
  assert.equal(signIns.identity.driver('acp').readAt('kimi'), 77);
  live.basicUsage = null;
  assert.equal(signIns.identity.driver('acp').readAt('kimi'), null);
  live.acpAdmission = null;
  assert.deepEqual(signIns.identity.instances('acp'), []);
});

test('a reader may ask for a longer answer than a plan takes', async () => {
  const long = 'x'.repeat(70 * 1024);
  const spawn = (_a: string[], _o: unknown, on: any) => {
    on.onData(long);
    on.onExit({ exitCode: 0 });
    return { kill() {} };
  };
  assert.equal((await runQuiet(['x'], { env: {}, timeoutMs: 1 }, spawn)).output.length, 64 * 1024);
  assert.equal((await runQuiet(['x'], { env: {}, timeoutMs: 1, maxOutput: 100_000 }, spawn)).output.length, long.length);
});
