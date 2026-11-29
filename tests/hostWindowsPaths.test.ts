// A Windows Host's files and endpoint (host/src/paths.mjs, server.mjs): data in %LOCALAPPDATA%, config in %APPDATA%, a named pipe keyed on the data dir, a loopback port for the SSH tunnel, and a CLI token that has no folder beside the pipe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore: plain ESM without declarations
import { createPaths as typedPaths, ensureSocketDir, isPipe, privateFolderCommand } from '../host/src/paths.mjs';

/** The paths with the Windows forward read as present (these tests only build Windows ones where they read it). */
const createPaths = (o: Parameters<typeof typedPaths>[0]): any => typedPaths(o);
// @ts-ignore: plain ESM without declarations
import { callHost, startServer, tokenPath } from '../host/src/server.mjs';

const home = 'C:\\Users\\me';
const win = {
  platform: 'win32' as const,
  home,
  env: { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local', APPDATA: 'C:\\Users\\me\\AppData\\Roaming' },
};

test('the default Windows Host: data in LOCALAPPDATA, config in APPDATA, a pipe and a loopback port of its own', () => {
  const p = createPaths(win);
  assert.equal(p.dataDir, 'C:\\Users\\me\\AppData\\Local\\mopilot-host');
  assert.equal(p.configDir, 'C:\\Users\\me\\AppData\\Roaming\\mopilot-host');
  assert.equal(p.lockPath, 'C:\\Users\\me\\AppData\\Local\\mopilot-host\\host.lock');
  assert.match(p.socketPath, /^\\\\\.\\pipe\\mopilot-host-[0-9a-f]{12}$/);
  assert.equal(p.forward.host, '127.0.0.1');
  assert.ok(p.forward.port >= 40000 && p.forward.port < 49000, String(p.forward.port));
  assert.deepEqual(createPaths(win), p, 'the same every time: the CLI finds the server');
});

test('I: the default spelled out in another case is the default Host (Windows paths are case-blind), and the env folders have fallbacks', () => {
  const p = createPaths(win);
  const spelled = createPaths({ ...win, dataDir: 'c:\\users\\ME\\appdata\\local\\MOPILOT-HOST' });
  assert.equal(spelled.configDir, p.configDir);
  assert.equal(spelled.socketPath, p.socketPath);
  const bare = createPaths({ platform: 'win32', home, env: {} });
  assert.equal(bare.dataDir, p.dataDir);
  assert.equal(bare.configDir, p.configDir);
  assert.equal(createPaths({ platform: 'win32', home, env: { MOPILOT_HOST_DATA: 'D:\\h' } }).dataDir, 'D:\\h');
});

test('another data dir is another Host: its config inside it, another pipe, another port', () => {
  const p = createPaths(win);
  const other = createPaths({ ...win, dataDir: 'D:\\hosts\\b' });
  assert.equal(other.configDir, 'D:\\hosts\\b\\config');
  assert.notEqual(other.socketPath, p.socketPath);
  assert.notEqual(other.forward.port, p.forward.port);
});

test('MOPILOT_HOST_PORT names the port; one that is no port is ignored', () => {
  assert.equal(createPaths({ ...win, env: { ...win.env, MOPILOT_HOST_PORT: '52000' } }).forward.port, 52000);
  const keyed = createPaths(win).forward.port;
  for (const bad of ['0', '65536', 'x', '1.5', '-1'])
    assert.equal(createPaths({ ...win, env: { ...win.env, MOPILOT_HOST_PORT: bad } }).forward.port, keyed, bad);
});

test('a POSIX Host has no forward, and asks for no uid where the platform has none', () => {
  assert.equal(createPaths({ platform: 'linux', home: '/home/me', env: {}, uid: 1 }).forward, undefined);
  const getuid = process.getuid;
  try {
    // @ts-ignore: Windows has no getuid
    process.getuid = undefined;
    // a deep data dir needs the uid for its short socket folder: -1 there, a name no real user has
    assert.match(createPaths({ platform: 'linux', home: '/h', env: {}, dataDir: `/${'d'.repeat(120)}` }).socketPath, /mopilot-host--1\//);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nouid-'));
    // an existing folder is never this user's when the uid is unknown: refused, never trusted
    assert.throws(() => ensureSocketDir(dir), /not a private folder/);
  } finally {
    process.getuid = getuid;
  }
});

test('isPipe tells a named pipe from a path', () => {
  for (const p of ['\\\\.\\pipe\\x', '\\\\?\\pipe\\x', '\\\\.\\PIPE\\x', '\\\\.\\pipe\\']) assert.equal(isPipe(p), true, p);
  for (const p of ['/tmp/x.sock', 'C:\\pipe\\x', '\\\\server\\pipe\\x', 'pipe']) assert.equal(isPipe(p), false, p);
});

test('the CLI token of a pipe is in this user temp folder, named for the pipe; a socket keeps its token beside it', () => {
  assert.equal(
    tokenPath('\\\\.\\pipe\\mopilot-host-abc', 'C:\\Users\\me\\AppData\\Local\\Temp'),
    'C:\\Users\\me\\AppData\\Local\\Temp\\mopilot-host-abc.token',
  );
  assert.equal(tokenPath('/d/host.sock'), '/d/host.sock.token');
  assert.equal(tokenPath('\\\\.\\pipe\\p'), path.win32.join(os.tmpdir(), 'p.token'));
});

/** A port nothing listens on right now. */
async function freePort() {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  const { port } = s.address() as net.AddressInfo;
  await new Promise((r) => s.close(r));
  return port;
}

/** One request over TCP, answered as the socket would answer it. */
function askPort(port: number, method: string) {
  return new Promise<any>((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    let buffer = '';
    socket.setEncoding('utf8');
    socket.on('error', reject);
    socket.on('connect', () => socket.write(`${JSON.stringify({ id: 1, method })}\n`));
    socket.on('data', (chunk) => {
      buffer += chunk;
      if (buffer.includes('\n')) {
        socket.end();
        resolve(JSON.parse(buffer.split('\n')[0]));
      }
    });
  });
}

test('the forward port is served as the socket is, on loopback, and goes with the Host', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fwd-'));
  const port = await freePort();
  const paths = { ...createPaths({ dataDir, env: {} }), forward: { host: '127.0.0.1', port } };
  const server = await startServer({ paths });
  const viaSocket = await callHost(paths.socketPath, 'status', undefined, { anonymous: true });
  const viaPort = await askPort(port, 'status');
  assert.deepEqual(Object.keys(viaPort).sort(), Object.keys(viaSocket ?? {}).sort());
  await server.close();
  await assert.rejects(askPort(port, 'status'), /ECONNREFUSED/);
});

test('B: a forward port in use stops the start, says which port and how to pick another, and leaves no lock or listener', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fwd-busy-'));
  const busy = net.createServer();
  await new Promise<void>((r) => busy.listen(0, '127.0.0.1', () => r()));
  const { port } = busy.address() as net.AddressInfo;
  const paths = { ...createPaths({ dataDir, env: {} }), forward: { host: '127.0.0.1', port } };
  await assert.rejects(startServer({ paths }), new RegExp(`Port ${port} on 127\\.0\\.0\\.1 is in use or reserved.*MOPILOT_HOST_PORT`));
  assert.equal(fs.existsSync(paths.lockPath), false);
  // the socket's server was closed too: a second start takes the data dir
  const again = await startServer({ paths: { ...paths, forward: undefined } });
  await again.close();
  busy.close();
});

test('B: a forward that fails otherwise is that failure', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fwd-bad-'));
  const paths = { ...createPaths({ dataDir, env: {} }), forward: { host: '203.0.113.1', port: await freePort() } };
  await assert.rejects(startServer({ paths }), /EADDRNOTAVAIL/);
});

test('a pipe is never made, narrowed or removed as a file (on Windows it is no file)', async () => {
  // on Linux a pipe-shaped name is a relative socket path: the server must not chmod or remove it as the Host's own file
  const cwd = process.cwd();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pipe-'));
  process.chdir(dir);
  try {
    const dataDir = path.join(dir, 'data');
    const socketPath = '\\\\.\\pipe\\mopilot-host-test';
    const closed: any[] = [];
    const server = await startServer({
      paths: { dataDir, socketPath, lockPath: path.join(dataDir, 'host.lock') },
      makePrivate: (c: any) => (closed.push(c), { status: 0 }),
    });
    // a Windows Host's data folder is closed to other users (chmod does nothing there)
    assert.deepEqual(
      closed.map((c) => [c.bin, c.args[0], c.args[1]]),
      [['icacls.exe', dataDir, '/inheritance:r']],
    );
    const token = tokenPath(socketPath);
    assert.ok(fs.existsSync(token), 'the token is in the temp folder');
    await server.close();
    assert.equal(fs.existsSync(token), false);
  } finally {
    process.chdir(cwd);
  }
});

test('B: a Windows data folder that cannot be closed to other users is not served from; one that is, is', async () => {
  const cwd = process.cwd();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pipe-acl-'));
  process.chdir(dir);
  try {
    const dataDir = path.join(dir, 'data');
    const paths = { dataDir, socketPath: '\\\\.\\pipe\\mopilot-host-acl', lockPath: path.join(dataDir, 'host.lock') };
    await assert.rejects(
      startServer({ paths, makePrivate: () => ({ status: 5, stderr: 'Access is denied.\n' }) }),
      /Could not close .* to other users \(Access is denied\.\); the Host does not serve from it/,
    );
    await assert.rejects(startServer({ paths, makePrivate: () => ({ status: 2 }) }), /\(icacls 2\)/);
  } finally {
    process.chdir(cwd);
  }
});

test('the command that closes a Windows folder grants this user alone, with or without a domain', () => {
  assert.deepEqual(privateFolderCommand('C:\\h', { USERDOMAIN: 'PC', USERNAME: 'me' }), {
    bin: 'icacls.exe',
    args: ['C:\\h', '/inheritance:r', '/grant:r', 'PC\\me:(OI)(CI)F', '/Q'],
  });
  assert.equal(privateFolderCommand('C:\\h', { USERNAME: 'me' }).args[3], 'me:(OI)(CI)F');
});

test('B: a forward port Windows reserved (EACCES) says the same as one in use', async () => {
  // a port below 1024 is refused to a user without privilege, as a reserved range is on Windows
  if (process.getuid?.() === 0) return;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fwd-acc-'));
  const paths = { ...createPaths({ dataDir, env: {} }), forward: { host: '127.0.0.1', port: 81 } };
  await assert.rejects(startServer({ paths }), /Port 81 on 127\.0\.0\.1 is in use or reserved.*MOPILOT_HOST_PORT/);
});

test('B: without icacls (here, as on a Windows missing it) a Windows data folder is not served from', async () => {
  const cwd = process.cwd();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pipe-noacl-'));
  process.chdir(dir);
  try {
    const dataDir = path.join(dir, 'data');
    // the default runner: on this POSIX machine there is no icacls.exe to run
    await assert.rejects(
      startServer({ paths: { dataDir, socketPath: '\\\\.\\pipe\\mopilot-host-noacl', lockPath: path.join(dataDir, 'host.lock') } }),
      /Could not close .* to other users/,
    );
  } finally {
    process.chdir(cwd);
  }
});
