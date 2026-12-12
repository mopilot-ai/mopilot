// The Linux helper's launch, hello and peer rules, its lifetime and its command line (native/linux-helper): the
// launch config it accepts, the first message it requires, one connection at a time, and when it exits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { main, startBridge } from '../native/linux-helper/bridge.mjs';
import { loadLaunchConfig } from '../native/linux-helper/launchConfig.mjs';
import { MAX_LINE } from '../native/linux-helper/rpc.mjs';
import { APPS, fakeDesktop } from './support/linux-helper-kit.ts';

const BRIDGE = fileURLToPath(new URL('../native/linux-helper/bridge.mjs', import.meta.url));
const TOKEN = 't'.repeat(64);
const uid = process.getuid!();

type Desktop = ReturnType<typeof fakeDesktop>;

function desktop(t: any) {
  const d = fakeDesktop();
  t.after(d.remove);
  d.apps(APPS);
  return d;
}

/** A launch folder with a config, as main writes it. */
function launchFolder(d: Desktop, over: Record<string, unknown> = {}) {
  const dir = fs.mkdtempSync(path.join(d.root, 'l'));
  const configPath = path.join(dir, 'launch.json');
  const config = { socket: path.join(dir, 'h.sock'), token: TOKEN, mainPid: process.pid, denyBundleIds: [], ...over };
  fs.writeFileSync(configPath, JSON.stringify(config), { mode: 0o600 });
  return { dir, configPath, socket: config.socket as string };
}

const start = (d: Desktop, configPath: string, extra: Record<string, unknown> = {}) =>
  startBridge({ configPath, env: {}, parentPid: () => process.pid, procRoot: d.procRoot, python: d.python, script: d.script, ...extra });

/** A raw client: what it sends, and the replies until the helper closes or `count` arrived. */
async function client(socket: string) {
  const s = net.createConnection(socket);
  const replies: any[] = [];
  let text = '';
  s.on('data', (chunk) => {
    text += chunk;
    const lines = text.split('\n');
    text = lines.pop()!;
    replies.push(...lines.map((l) => JSON.parse(l)));
  });
  s.on('error', () => {});
  const closed = once(s, 'close');
  await once(s, 'connect');
  const until = async (count: number) => {
    while (replies.length < count) await new Promise((r) => setTimeout(r, 10));
    return replies;
  };
  return { socket: s, replies, closed, until, send: (m: unknown) => s.write(`${typeof m === 'string' ? m : JSON.stringify(m)}\n`) };
}

test('the first message must be hello with the launch token; a bad one closes and the helper keeps waiting', async (t) => {
  const d = desktop(t);
  const l = launchFolder(d);
  const bridge = await start(d, l.configPath);
  t.after(() => bridge.close('test over'));
  const bad = [
    'not json',
    { jsonrpc: '2.0', id: 1, method: 'apps.list' },
    { jsonrpc: '2.0', id: 1, method: 'hello', params: { token: 'x'.repeat(64) } },
    { jsonrpc: '2.0', id: 1, method: 'hello', params: { token: 'short' } },
    { jsonrpc: '2.0', id: 1, method: 'hello', params: { token: 7 } },
    { jsonrpc: '2.0', method: 'hello', params: 'x' },
  ];
  for (const message of bad) {
    const c = await client(l.socket);
    // a second request in the same write is never read
    c.send(
      `${typeof message === 'string' ? message : JSON.stringify(message)}\n${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'apps.list' })}`,
    );
    await c.closed;
    // the helper frees its one connection once its own end has closed
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(
      c.replies.map((r) => r.error.data.reason),
      ['unauthorized'],
      JSON.stringify(message),
    );
  }
  assert.deepEqual(d.operations(), []);

  const main_ = await client(l.socket);
  main_.send('');
  main_.send({ jsonrpc: '2.0', id: 1, method: 'hello', params: { token: TOKEN } });
  await main_.until(1);
  // one connection at a time
  const other = await client(l.socket);
  await other.closed;
  main_.send('garbage');
  main_.send({ id: 3 });
  main_.send({ method: 'ping' });
  const replies = await main_.until(4);
  assert.deepEqual(
    replies.slice(1).map((r) => r.error?.code ?? r.id),
    [-32700, -32700, null],
  );
  // an oversized line ends the connection, and with it the helper
  main_.socket.write('x'.repeat(MAX_LINE + 1));
  assert.equal(await bridge.closed, 'main disconnected');
  assert.equal(fs.existsSync(l.socket), false);
});

test('an unexpected failure is answered as internal', async (t) => {
  const d = desktop(t);
  const l = launchFolder(d);
  const bridge = await start(d, l.configPath);
  t.after(() => bridge.close('test over'));
  const c = await client(l.socket);
  c.send({ id: 1, method: 'hello', params: { token: TOKEN } });
  await c.until(1);
  d.reply('list_apps', { ok: true, apps: [null] });
  c.send({ id: 2, method: 'apps.list' });
  assert.equal((await c.until(2))[1].error.data.reason, 'internal');
  c.send({ id: 3, method: 'shutdown' });
  c.send({ id: 4, method: 'ping' });
  assert.equal(await bridge.closed, 'shutdown');
  bridge.close('again');
});

test('the helper exits when nobody connects in time, and when main is gone', async (t) => {
  const d = desktop(t);
  const idle = await start(d, launchFolder(d).configPath, { startTimeoutMs: 20 });
  assert.equal(await idle.closed, 'nobody connected');
  let parent = process.pid;
  const orphan = await start(d, launchFolder(d).configPath, { parentPid: () => parent, watchMs: 10 });
  await new Promise((r) => setTimeout(r, 40));
  parent = 1;
  assert.equal(await orphan.closed, 'main exited');
});

test('it refuses a launch it was not given by its parent, and a socket it cannot listen on', async (t) => {
  const d = desktop(t);
  await assert.rejects(start(d, launchFolder(d).configPath, { parentPid: () => 4242 }), /not started by the process/);
  const taken = launchFolder(d);
  fs.writeFileSync(taken.socket, '');
  await assert.rejects(start(d, taken.configPath), /EADDRINUSE/);
  // with nothing replaced: this process's parent, user and environment
  const l = launchFolder(d, { mainPid: process.ppid });
  const bridge = await startBridge({ configPath: l.configPath });
  bridge.close('test over');
  assert.equal(await bridge.closed, 'test over');
});

test('the launch config: a private file in a private folder, with a socket beside it, a long token and a real pid', (t) => {
  const d = desktop(t);
  const load = (over: Record<string, unknown>, change: (l: ReturnType<typeof launchFolder>) => void = () => {}) => {
    const l = launchFolder(d, over);
    change(l);
    return () => loadLaunchConfig(l.configPath, uid);
  };
  assert.deepEqual(load({ denyBundleIds: undefined })().denyBundleIds, []);
  assert.throws(
    load({}, (l) => fs.chmodSync(l.dir, 0o755)),
    /open to other users/,
  );
  assert.throws(
    load({}, (l) => fs.chmodSync(l.configPath, 0o644)),
    /open to other users/,
  );
  assert.throws(
    load({}, (l) => (fs.rmSync(l.configPath), fs.mkdirSync(l.configPath))),
    /not a file/,
  );
  assert.throws(() => loadLaunchConfig(path.join(d.python, 'x'), uid), /not a folder/);
  assert.throws(() => loadLaunchConfig(launchFolder(d).configPath, uid + 1), /another user/);
  assert.throws(
    load({}, (l) => fs.writeFileSync(l.configPath, 'nope')),
    /not JSON/,
  );
  assert.throws(
    load({}, (l) => fs.writeFileSync(l.configPath, 'null')),
    /socket must be/,
  );
  assert.throws(load({ socket: '/tmp/elsewhere.sock' }), /socket must be/);
  assert.throws(load({ socket: 'h.sock' }), /socket must be/);
  const long = launchFolder(d);
  fs.writeFileSync(long.configPath, JSON.stringify({ socket: path.join(long.dir, 's'.repeat(120)), token: TOKEN, mainPid: 5 }));
  assert.throws(() => loadLaunchConfig(long.configPath, uid), /too long/);
  assert.throws(load({ token: 'short' }), /token too short/);
  assert.throws(load({ token: 5 }), /token too short/);
  assert.throws(load({ mainPid: 1 }), /bad main pid/);
  assert.throws(load({ mainPid: '5' }), /bad main pid/);
  assert.throws(load({ denyBundleIds: [1] }), /bad deny list/);
  assert.throws(load({ denyBundleIds: 'x' }), /bad deny list/);
});

test('the command line: it runs until the helper ends, and a refused launch exits 65 with why', async () => {
  const seen: any[] = [];
  const io = { exit: (code: number) => seen.push(code) as never, log: (line: string) => seen.push(line) };
  await main(['--launch', '/c'], { ...io, start: (async () => ({ closed: Promise.resolve('shutdown') })) as any });
  await main([], io);
  await main(['--launch'], io);
  await main(['--launch', '/c'], { ...io, start: async () => Promise.reject('plain') });
  assert.deepEqual(seen, [
    0,
    '[computer-use] usage: bridge.mjs --launch <config>',
    65,
    '[computer-use] usage: bridge.mjs --launch <config>',
    65,
    '[computer-use] plain',
    65,
  ]);
  const child = spawn(process.execPath, [BRIDGE], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (c) => (stderr += c));
  const [code] = await once(child, 'close');
  assert.equal(code, 65);
  assert.match(stderr, /usage: bridge\.mjs/);
});
