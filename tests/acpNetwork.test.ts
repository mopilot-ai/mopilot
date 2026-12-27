// The network settings of ACP harness processes (electron/harness/acp/network.cjs): off unchanged; on, loopback off every proxy and the macOS system proxy where the environment names none, at every place a process starts.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createAcpNetwork, networkEnv, parseSystemProxy, withSystemProxy } = require('../electron/harness/acp/network.cjs');
const { startAgent } = require('../electron/harness/acp/launch.cjs');
const { loginAgent } = require('../electron/harness/acp/signin.cjs');
const { Admission } = require('../electron/harness/admission.cjs');
const { AcpHost } = require('../electron/harness/acp.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-network-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const SCUTIL = `<dictionary> {
  ExceptionsList : <array> {
    0 : *.local
    1 : 169.254/16
    2 : intranet.example
  }
  ExcludeSimpleHostnames : 1
  HTTPEnable : 1
  HTTPPort : 7890
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 1
  HTTPSPort : 7891
  HTTPSProxy : fe80::1
  SOCKSEnable : 1
  SOCKSProxy : 127.0.0.1
}
`;

test('scutil output names the proxies that are on and the hosts that skip them; SOCKS is left out', () => {
  assert.deepEqual(parseSystemProxy(SCUTIL), {
    http: 'http://127.0.0.1:7890',
    https: 'http://[fe80::1]:7891',
    bypass: ['.local', '169.254/16', '169.254.0.0/16', 'intranet.example'],
  });
  const ranges = '<dictionary> {\n  ExceptionsList : <array> {\n    0 : 10.*\n    1 : 192.168.*\n    2 : 172.16.1.*\n  }\n}\n';
  assert.deepEqual(parseSystemProxy(ranges).bypass, ['10.*', '10.0.0.0/8', '192.168.*', '192.168.0.0/16', '172.16.1.*', '172.16.1.0/24']);
  // an interface's own settings, nested under __SCOPED__, are not the system's
  const scoped =
    '<dictionary> {\n  FTPPassive : 1\n  __SCOPED__ : <dictionary> {\n    en1 : <dictionary> {\n      ExceptionsList : <array> {\n        0 : scoped.example\n      }\n      HTTPEnable : 1\n      HTTPProxy : other\n      HTTPPort : 8\n    }\n  }\n}\n';
  assert.deepEqual(parseSystemProxy(scoped), { http: null, https: null, bypass: [] });
  assert.deepEqual(parseSystemProxy('<dictionary> {\n  HTTPEnable : 0\n  HTTPProxy : p\n  HTTPSEnable : 1\n}\n'), {
    http: null,
    https: null,
    bypass: [],
  });
  assert.equal(parseSystemProxy('<dictionary> {\n  HTTPEnable : 1\n  HTTPProxy : proxy.corp\n}\n').http, 'http://proxy.corp');
});

test('the system proxy fills in only where the environment names no proxy, keeping its own NO_PROXY', () => {
  const system = { http: 'http://h:1', https: 'http://s:2', bypass: ['.local'] };
  for (const name of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) {
    for (const value of ['http://mine:3', '']) {
      const env = { [name]: value };
      assert.equal(withSystemProxy(env, system), env, `${name}=${value}`);
    }
  }
  const env = { KEEP: '1' };
  assert.equal(withSystemProxy(env, { http: null, https: null, bypass: ['x'] }), env);
  assert.deepEqual(withSystemProxy({ NO_PROXY: 'a,b' }, system), {
    HTTP_PROXY: 'http://h:1',
    http_proxy: 'http://h:1',
    HTTPS_PROXY: 'http://s:2',
    https_proxy: 'http://s:2',
    NO_PROXY: 'a,b,.local',
    no_proxy: 'a,b,.local',
  });
  assert.deepEqual(withSystemProxy({ NO_PROXY: '', no_proxy: 'c' }, { http: null, https: 'http://s:2', bypass: ['c'] }), {
    HTTPS_PROXY: 'http://s:2',
    https_proxy: 'http://s:2',
    NO_PROXY: 'c',
    no_proxy: 'c',
  });
  assert.equal(withSystemProxy({ NO_PROXY: 'a', no_proxy: 'b' }, system).NO_PROXY, 'a,b,.local');
  assert.deepEqual(withSystemProxy({}, { http: 'http://h:1', https: null, bypass: [] }), {
    HTTP_PROXY: 'http://h:1',
    http_proxy: 'http://h:1',
  });
});

const on = (key: string) => key === 'acp.proxy';
const scutil = (output: string, failure: Error | null = null) => {
  const calls: unknown[][] = [];
  const execFile = (file: string, args: string[], options: object, done: (e: Error | null, out: string) => void) => {
    calls.push([file, args, options]);
    done(failure, output);
  };
  return { calls, execFile: execFile as any };
};

test('off, the environment is the one given and nothing is read; on, macOS adds the system proxy with loopback direct', async () => {
  const read = scutil(SCUTIL);
  const env = { PATH: '/bin' };
  assert.equal(await createAcpNetwork({ flags: () => false, platform: 'darwin', execFile: read.execFile })(env), env);
  assert.equal(read.calls.length, 0);
  const out = await createAcpNetwork({ flags: on, platform: 'darwin', execFile: read.execFile })(env);
  assert.deepEqual(read.calls, [['/usr/sbin/scutil', ['--proxy'], { timeout: 2000 }]]);
  assert.equal(out.HTTPS_PROXY, 'http://[fe80::1]:7891');
  assert.equal(out.NO_PROXY, '.local,169.254/16,169.254.0.0/16,intranet.example,127.0.0.1,localhost,::1');
  assert.equal(out.no_proxy, out.NO_PROXY);
  assert.deepEqual(env, { PATH: '/bin' }, 'the given environment is not changed');
});

test('elsewhere, and when the read fails, loopback still goes direct and the environment keeps its own proxy', async () => {
  const read = scutil(SCUTIL);
  const linux = await createAcpNetwork({ flags: on, platform: 'linux', execFile: read.execFile })({ HTTP_PROXY: 'http://p:1' });
  assert.deepEqual(linux, { HTTP_PROXY: 'http://p:1', NO_PROXY: '127.0.0.1,localhost,::1', no_proxy: '127.0.0.1,localhost,::1' });
  assert.equal(read.calls.length, 0);
  const failing = scutil('', new Error('no scutil'));
  const out = await createAcpNetwork({ flags: on, platform: 'darwin', execFile: failing.execFile })({});
  assert.deepEqual(out, { NO_PROXY: '127.0.0.1,localhost,::1', no_proxy: '127.0.0.1,localhost,::1' });
  // with no stand-in the read goes through the proc port: named macOS here, so a Linux runner takes that road too (and
  // finds no scutil)
  const real = await createAcpNetwork({ flags: on, platform: 'darwin' })({});
  assert.match(real.NO_PROXY, /localhost/);
});

test('a host given no network settings starts with the environment itself', async () => {
  const env = { A: '1' };
  assert.equal(await networkEnv(undefined, env), env);
  assert.deepEqual(await networkEnv(async (e: object) => ({ ...e, B: '2' }), env), { A: '1', B: '2' });
});

const quirks = () => ({ label: 'Fake', bins: ['fake'], args: [], env: { QUIRK: '1' } });
const captured: Record<string, string | undefined>[] = [];
const spawnFn = (_command: string, _args: string[], o: { env: Record<string, string> }) => {
  captured.push(o.env);
  throw new Error('captured');
};
const network = async (env: object) => ({ ...env, NETWORKED: '1' });

test('every way an ACP process starts gives it the network settings: a chat’s, a sign-in’s and an admission check’s', async () => {
  captured.length = 0;
  const host = {
    quirksOf: quirks,
    envOf: () => ({ SHELL: '1' }),
    mcpEnvOf: () => ({}),
    resolveBin: async () => process.execPath,
    admittedFn: async () => null,
    agents: new Map(),
    codingAgents: new Map(),
    cwd: dir,
    dataDir: dir,
    spawnFn,
    network,
  };
  await assert.rejects(startAgent(host, 'fake'), /captured/);
  await assert.rejects(loginAgent(host, 'fake'), /captured/);
  const admission = new Admission({
    ids: ['fake'],
    file: path.join(dir, 'admission.json'),
    // a complete quirks entry, so the check gets as far as starting the process
    quirks: () => ({ ...require('../electron/harness/quirks/index.cjs').quirks('gemini'), ...quirks(), launch: undefined }),
    resolveBin: () => process.execPath,
    env: () => ({ SHELL: '1' }),
    tools: { end: () => {} },
    dataDir: dir,
    spawnFn,
    network,
  });
  await admission.refresh({ force: true, only: 'fake' });
  assert.ok(captured.length >= 3, String(captured.length));
  for (const env of captured) assert.deepEqual([env.SHELL, env.QUIRK, env.NETWORKED], ['1', '1', '1']);
});

test('a chat kept apart and quirks with no environment of their own get them too', async () => {
  captured.length = 0;
  const bare = { label: 'Fake', bins: ['fake'], launch: async () => ({ args: [] }) };
  const isolation = { env: async () => ({ APART: '1' }), tools: 'none', config: () => ({}) };
  const host = {
    quirksOf: () => ({ ...bare, isolation }),
    envOf: () => ({ SHELL: '1' }),
    mcpEnvOf: () => ({}),
    resolveBin: async () => process.execPath,
    admittedFn: async () => null,
    agents: new Map(),
    codingAgents: new Map(),
    cwd: dir,
    dataDir: dir,
    spawnFn,
    network,
    terminalAuth: () => true,
  };
  const { unconfined } = require('../electron/harness/acp/isolation.cjs');
  assert.equal(unconfined(host.quirksOf()), null);
  await assert.rejects(startAgent(host, 'fake', { isolated: true }), /captured/);
  await assert.rejects(startAgent(host, 'fake'), /captured/);
  await assert.rejects(loginAgent(host, 'fake'), /captured/);
  assert.deepEqual(
    captured.map((e) => [e.NETWORKED, e.APART]),
    [
      ['1', '1'],
      ['1', undefined],
      ['1', undefined],
    ],
  );
});

test('the AcpHost keeps the network settings it is given', () => {
  const host = new AcpHost({ items: {}, quirks, resolveBin: () => null, network });
  assert.equal(host.network, network);
});

test('the app’s composition gives admission, and the AcpHost built from the same options, the flag-gated settings', async (t) => {
  const { openAdmission, NO_SAGE_MCP } = require('../electron/app/acpAdmission.cjs');
  const { EventEmitter } = require('node:events');
  const common: any = { ids: [], quirks, resolveBin: () => null, env: () => ({}), dataDir: dir, tools: NO_SAGE_MCP };
  const app = Object.assign(new EventEmitter(), { getPath: () => dir, getVersion: () => '1.0.0' });
  const admission = openAdmission({ common, app, killed: () => null, broadcastAll: () => {} });
  t.after(() => admission.registry.dispose());
  assert.equal(admission.o.network, common.network);
  // acp.proxy ships on: the environment comes back with loopback kept off any proxy (an exported proxy of its own is left as set)
  const env = { A: '1', HTTP_PROXY: 'http://exported:1' };
  const out = await common.network(env);
  assert.equal(out.A, '1');
  assert.equal(out.HTTP_PROXY, 'http://exported:1');
  assert.match(out.NO_PROXY, /127\.0\.0\.1/);
});
