// The Windows computer-use helper's side in main (#5881's seam): its default-off switch, where its exe is, the named
// pipe, the spawn and the check that the helper on the pipe is the one spawned, no build stamp, the shared Windows
// app table's tiers, and the `unsupported` reason. The helper itself is tested on CI's Windows runner (native/windows-helper).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { computerSupport, assertComputerSupport, WINDOWS_HELPER_FLAG } = require('../electron/capabilities/computerPlatforms.cjs');
const launch = require('../electron/capabilities/computerLaunch.cjs');
const { ComputerHelper } = require('../electron/capabilities/computer.cjs');
const { helperAppPath, lineDecoder } = require('../electron/capabilities/computerContract.cjs');
const { computerHealth } = require('../electron/capabilities/capabilityHealth.cjs');
const { helperError } = require('../electron/capabilities/tools/computerErrors.cjs');
const { tierOf, isHostName } = require('../electron/capabilities/contract/desktopPolicy.cjs');
const { FLAG_DEFS } = await import('../shared/flagDefs.mjs');
const windowsApps = require('../shared/computerWindowsApps.json');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cu-win-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const exe = path.join(dir, 'MoPilotComputerUse.exe');
fs.writeFileSync(exe, '');

test('the switch ships off, as a dated toggle', () => {
  const def: any = FLAG_DEFS.find((d: any) => d.key === WINDOWS_HELPER_FLAG);
  assert.ok(def);
  assert.equal(def.default, false);
  assert.equal(def.mode, 'toggle');
  assert.match(def.remove, /^\d{4}-\d{2}-\d{2}$/);
});

test('Windows is supported only with its switch on; the default reads the flag (off)', () => {
  assert.deepEqual(computerSupport('win32', true), { supported: true });
  assert.equal(computerSupport('win32', false).reasonCode, 'computer.windows');
  assert.equal(computerSupport('win32').reasonCode, 'computer.windows');
  assert.deepEqual(computerSupport('darwin', false), { supported: true });
  assert.equal(computerSupport('linux', true).reasonCode, 'computer.platform');
  assert.doesNotThrow(() => assertComputerSupport('win32', true));
  assert.throws(() => assertComputerSupport('win32', false), /on Windows is in preview and turned off/);
  assert.equal(new ComputerHelper({ appPath: exe, platform: 'win32' }).installed, false);
  assert.equal(new ComputerHelper({ appPath: exe, platform: 'win32', windowsHelper: true }).installed, true);
});

test('where the exe is, what builds it, and the pipe', () => {
  assert.equal(launch.windowsHelperPath({ repoRoot: '/r' }), path.join('/r', 'native/windows-helper/build', 'MoPilotComputerUse.exe'));
  assert.equal(
    launch.windowsHelperPath({ packaged: true, resourcesPath: '/res', repoRoot: '/r' }),
    path.join('/res', 'computer-use', 'MoPilotComputerUse.exe'),
  );
  assert.equal(helperAppPath({ platform: 'win32', repoRoot: '/r' }), launch.windowsHelperPath({ repoRoot: '/r' }));
  assert.match(helperAppPath({ platform: 'darwin', repoRoot: '/r' }), /native\/helper\/build\/MoPilot\.app$/);
  assert.equal(launch.buildHint('win32'), `run ${launch.WINDOWS_BUILD}`);
  assert.equal(launch.buildHint('darwin'), 'run node scripts/build-helper.mjs');
  assert.equal(
    launch.helperSocketPath('/d', 'win32', () => 'ab'),
    '\\\\.\\pipe\\mopilot-cu-ab',
  );
  assert.match(launch.helperSocketPath('/d', 'win32'), /^\\\\\.\\pipe\\mopilot-cu-[0-9a-f]{32}$/);
  assert.equal(launch.helperSocketPath('/d', 'darwin'), path.join('/d', 'h.sock'));
});

/** A helper stand-in listening on `socketPath` whose hello reports `pid`. */
function standIn(socketPath: string, pid: number) {
  const conns: net.Socket[] = [];
  const server = net.createServer((s) => {
    conns.push(s);
    s.setEncoding('utf8');
    s.on(
      'data',
      lineDecoder((m: any) => {
        const result = m.method === 'hello' ? { pid, platform: 'win32', permissions: { accessibility: true, screenRecording: true } } : {};
        s.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\n');
      }),
    );
  });
  server.listen(socketPath);
  return { close: () => (conns.forEach((c) => c.destroy()), server.close()) };
}

/** A fake spawn of the exe: it starts the stand-in (or not), and the child has `pid`. */
function fakeSpawn(o: { pid?: number; helloPid?: number; exitCode?: number; stderr?: string; error?: boolean } = {}) {
  const calls: any[] = [];
  const servers: { close: () => void }[] = [];
  const spawn = (cmd: string, args: string[], opts: any) => {
    calls.push({ cmd, args, opts });
    const child: any = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = o.pid ?? 4321;
    const config = JSON.parse(fs.readFileSync(args.at(-1)!, 'utf8'));
    setImmediate(() => {
      if (o.error) return child.emit('error', new Error('spawn UNKNOWN'));
      child.emit('spawn');
      if (o.exitCode !== undefined) {
        if (o.stderr) child.stderr.emit('data', o.stderr);
        return child.emit('exit', o.exitCode);
      }
      servers.push(standIn(config.socket, o.helloPid ?? child.pid));
    });
    return child;
  };
  return { spawn, calls, close: () => servers.forEach((s) => s.close()) };
}

const socketFor = (d: string) => path.join(d, 'h.sock');

test('start on Windows: spawns the exe with the config, connects on the pipe, and the helper is the one spawned', async () => {
  const fake = fakeSpawn();
  const h = new ComputerHelper({
    appPath: exe,
    platform: 'win32',
    windowsHelper: true,
    spawn: fake.spawn,
    socketFor,
    mainPid: 99,
    expectedDigest: 'abc',
  });
  const info = await h.start();
  assert.equal(info.pid, 4321);
  const [{ cmd, args, opts }] = fake.calls;
  assert.equal(cmd, exe);
  assert.equal(args[0], '--launch');
  assert.deepEqual(opts.stdio, ['ignore', 'ignore', 'pipe']);
  assert.equal(opts.windowsHide, true);
  // no build stamp is expected of the Windows helper, even with a digest configured
  assert.equal(h.outdated, null);
  assert.equal(h.running, true);
  h.stop();
  fake.close();
});

test('start on Windows: a helper on the pipe that is not the spawned one is refused', async () => {
  const fake = fakeSpawn({ helloPid: 1 });
  const h = new ComputerHelper({ appPath: exe, platform: 'win32', windowsHelper: true, spawn: fake.spawn, socketFor });
  await assert.rejects(h.start(), /pid 1\) is not the one MoPilot started \(pid 4321\)/);
  assert.equal(h.running, false);
  fake.close();
});

test('start on Windows: a helper that exits at once says so with what it printed, before the connect timeout', async () => {
  const fake = fakeSpawn({ exitCode: 65, stderr: '[computer-use] bad launch config: token too short\n' });
  const h = new ComputerHelper({
    appPath: exe,
    platform: 'win32',
    windowsHelper: true,
    spawn: fake.spawn,
    socketFor,
    connectTimeoutMs: 60_000,
  });
  const t = Date.now();
  await assert.rejects(h.start(), /exited \(65\): \[computer-use\] bad launch config: token too short/);
  assert.ok(Date.now() - t < 10_000);
  // the connect retries end with the launch they waited for
  await new Promise((r) => setTimeout(r, 250));
  const quiet = fakeSpawn({ exitCode: 0 });
  await assert.rejects(
    new ComputerHelper({
      appPath: exe,
      platform: 'win32',
      windowsHelper: true,
      spawn: quiet.spawn,
      socketFor,
      connectTimeoutMs: 60_000,
    }).start(),
    /exited \(0\)$/,
  );
});

test('start on Windows: a spawn error, a missing exe and the switch off', async () => {
  await assert.rejects(
    new ComputerHelper({
      appPath: exe,
      platform: 'win32',
      windowsHelper: true,
      spawn: fakeSpawn({ error: true }).spawn,
      socketFor,
    }).start(),
    /spawn UNKNOWN/,
  );
  await assert.rejects(
    new ComputerHelper({ appPath: path.join(dir, 'none.exe'), platform: 'win32', windowsHelper: true }).start(),
    new RegExp(`not found at .*none\\.exe \\(run dotnet publish native/windows-helper`),
  );
  await assert.rejects(
    new ComputerHelper({ appPath: exe, platform: 'win32', windowsHelper: false }).start(),
    /on Windows is in preview and turned off/,
  );
});

test('the launch: an error after the spawn ends the waits, and a connection that comes after the exit is closed', async () => {
  const child: any = new EventEmitter();
  child.pid = 5;
  const spawn = () => (setImmediate(() => child.emit('spawn')), child);
  const launched = await launch.launchHelper(spawn, 'win32', exe, '/cfg');
  let late: any;
  const waiting = launched.until(new Promise((r) => (late = r)));
  child.emit('error', new Error('kill EPERM'));
  await assert.rejects(waiting, /kill EPERM/);
  let destroyed = false;
  late({ destroy: () => (destroyed = true) });
  await new Promise((r) => setImmediate(r));
  assert.equal(destroyed, true);
  // once the helper is gone, anything new waits for nothing
  await assert.rejects(launched.until(new Promise(() => {})), /kill EPERM/);
  assert.doesNotThrow(() => launched.check({ pid: 5 }));
  // and before a spawn, an error fails the launch
  const bad: any = new EventEmitter();
  await assert.rejects(
    launch.launchHelper(
      () => (setImmediate(() => bad.emit('error', new Error('ENOENT'))), bad),
      'win32',
      exe,
      '/c',
      () => '8.0.11',
    ),
    /ENOENT/,
  );
});

test(".NET's own error dialog is turned off for the helper", async () => {
  const spawned: any[] = [];
  const spawn = (...a: any[]) => {
    spawned.push(a);
    const c: any = new EventEmitter();
    setImmediate(() => c.emit('spawn'));
    return c;
  };
  await launch.launchHelper(spawn, 'win32', exe, '/c');
  assert.equal(spawned[0][2].env.DOTNET_DISABLE_GUI_ERRORS, '1');
});

test("a checkout's health names the Windows build", () => {
  const helper = { path: exe, version: null, installed: false, packaged: false, platform: 'win32', running: false };
  const h = computerHealth({ enabled: true, helper: { ...helper }, permissions: null });
  // the switch is off by default: Windows says computer use is not there, whatever the build
  assert.equal(h.reasonCode, 'computer.windows');
  const mac = computerHealth({ enabled: true, helper: { ...helper, platform: 'darwin' }, permissions: null });
  assert.match(mac.reason, /rebuild it \(node scripts\/build-helper\.mjs\)/);
});

test("the helper's unsupported reason reads as unavailable, not a failure to retry", () => {
  const e = helperError({ reason: 'unsupported', message: 'speech.status is not available on Windows' });
  assert.equal(e.kind ?? e.code, 'unavailable');
  assert.match(e.message, /isn't available in computer use on this computer: speech\.status is not available on Windows/);
});

test('the Windows app table: tiers in main match the shared ids, with prefix patterns', () => {
  assert.equal(tierOf('chrome.exe'), 'read');
  assert.equal(tierOf('MSEDGE.EXE'), 'read');
  assert.equal(tierOf('thebrowsercompany.arc_ttt!arc'), 'read');
  assert.equal(tierOf('windowsterminal.exe'), 'click');
  assert.equal(tierOf('microsoft.windowsterminal_8wekyb3d8bbwe!app'), 'click');
  assert.equal(tierOf('code.exe'), 'click');
  assert.equal(tierOf('notepad.exe'), 'full');
  // a macOS-style pattern keeps its meaning
  assert.equal(tierOf('com.jetbrains.intellij'), 'click');
  for (const id of windowsApps.read) assert.equal(tierOf(id.replace(/\*$/, 'x')), 'read', id);
  for (const id of windowsApps.click) assert.equal(tierOf(id.replace(/\*$/, 'x')), 'click', id);
  assert.equal(isHostName('MoPilot.exe'), true);
  assert.equal(isHostName('electron.exe'), true);
  assert.equal(isHostName('notepad.exe'), false);
});
