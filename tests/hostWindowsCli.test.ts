// The ops commands on Windows and in WSL (host/src/windowsCli.mjs, cli.mjs): one PATH, the task's facts, install and uninstall through the system's tools (faked), the tunnel's far end; and the pieces that differ there: tar, git's empty hooks folder, the org-key pipe, the opener, the app's view of a Windows Host.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore: plain ESM without declarations
import { onePath, runAll, runCommand, taskFacts, tunnelEnd } from '../host/src/windowsCli.mjs';
// @ts-ignore: plain ESM without declarations
import { main } from '../host/src/cli.mjs';
// @ts-ignore: plain ESM without declarations
import { loginShellPath } from '../host/src/loginPath.mjs';
// @ts-ignore: plain ESM without declarations
import { tarBin } from '../host/src/update.mjs';
// @ts-ignore: plain ESM without declarations
import { GIT_HARDENING, gitHardening, noHooksPath } from '../host/src/hostGit.mjs';
// @ts-ignore: plain ESM without declarations
import { createOrgKeyHelper } from '../host/src/orgKeyHelper.mjs';
// @ts-ignore: plain ESM without declarations
import { OPENER_NAMES, OPENED_ENV, createOpener } from '../host/src/opener.mjs';

const require = createRequire(import.meta.url);
const { validSocketPath } = require('../electron/host/hostReported.cjs');
const { startCommand } = require('../electron/host/installCommands.cjs');
const tmp = (p: string) => fs.mkdtempSync(path.join(os.tmpdir(), p));

test('onePath keeps one search path, the first of any spelling, under PATH', () => {
  assert.deepEqual(onePath({ Path: 'C:\\a', PATH: 'C:\\b', X: '1' }), { X: '1', PATH: 'C:\\a' });
  assert.deepEqual(onePath({ path: 'p' }), { PATH: 'p' });
  assert.deepEqual(onePath({ X: '1' }), { X: '1' });
});

test('runCommand waits and says how a command ended; one that cannot start is a failure with its reason', () => {
  assert.deepEqual(runCommand({ bin: '/bin/sh', args: ['-c', 'echo out; echo err >&2; exit 3'] }), {
    status: 3,
    stdout: 'out\n',
    stderr: 'err\n',
  });
  const missing = runCommand({ bin: '/nowhere/x', args: [] });
  assert.equal(missing.status, null);
  assert.match(missing.stderr, /ENOENT/);
});

test('task facts: Windows from the environment, WSL from what it says, nothing elsewhere', () => {
  assert.deepEqual(taskFacts({ platform: 'win32', env: { USERNAME: 'me', USERDOMAIN: 'PC' }, wsl: false }), {
    wsl: false,
    task: { userId: 'PC\\me' },
  });
  assert.deepEqual(taskFacts({ platform: 'win32', env: { USERNAME: 'me' }, wsl: false }), { wsl: false, task: { userId: 'me' } });
  assert.deepEqual(taskFacts({ platform: 'win32', env: {}, wsl: false }), { wsl: false, task: null });
  const never = () => assert.fail('asked');
  assert.equal(taskFacts({ platform: 'linux', env: {}, wsl: false, run: never }), null);
  assert.equal(taskFacts({ platform: 'darwin', env: {}, wsl: true, run: never }), null);
  const said = (status: number, stdout: string) => () => ({ status, stdout, stderr: '' });
  const wsl = taskFacts({ platform: 'linux', env: {}, wsl: true, run: said(0, '\\\\wsl.localhost\\Ubuntu\\\nPC\\me\n') });
  assert.equal(wsl?.wsl, true);
  assert.equal(wsl?.task?.distro, 'Ubuntu');
  assert.equal(wsl?.task?.user, os.userInfo().username);
  assert.equal(
    taskFacts({ platform: 'linux', env: {}, wsl: true, user: () => 'bob', run: said(0, '\\\\wsl$\\D\nPC\\me') })?.task?.user,
    'bob',
  );
  assert.deepEqual(taskFacts({ platform: 'linux', env: {}, wsl: true, run: said(1, '') }), { wsl: true, task: null });
});

test('runAll stops at the first failure and says which, with its first line', () => {
  const ran: string[] = [];
  const err: string[] = [];
  const run = (c: any) => (
    ran.push(c.bin), c.bin === 'bad' ? { status: 2, stdout: '', stderr: 'no access\nmore' } : { status: 0, stdout: '', stderr: '' }
  );
  assert.equal(
    runAll(
      [
        { bin: 'a', args: [] },
        { bin: 'bad', args: [] },
        { bin: 'c', args: [] },
      ],
      run,
      (l: string) => err.push(l),
    ),
    false,
  );
  assert.deepEqual(ran, ['a', 'bad']);
  assert.deepEqual(err, ['bad failed (2): no access']);
  assert.equal(
    runAll(
      [{ bin: 'x', args: [] }],
      () => ({ status: null, stdout: '', stderr: '' }),
      (l: string) => err.push(l),
    ),
    false,
  );
  assert.equal(err[1], 'x failed (no exit code): it printed nothing');
  assert.equal(
    runAll([], run, () => assert.fail()),
    true,
  );
});

test('the tunnel reaches a Windows Host at its loopback port, any other at its socket', () => {
  assert.equal(tunnelEnd({ socketPath: '\\\\.\\pipe\\x', forward: { host: '127.0.0.1', port: 50000 } }), '127.0.0.1:50000');
  assert.equal(tunnelEnd({ socketPath: '/d/host.sock' }), '/d/host.sock');
});

/** The CLI's io for a Windows install: every system command recorded, none run. */
function windowsIo(env: NodeJS.ProcessEnv, fail = '') {
  const out: string[] = [];
  const err: string[] = [];
  const ran: { bin: string; args: string[] }[] = [];
  const stopped: { bin: string; args: string[] }[] = [];
  return {
    out,
    err,
    ran,
    stopped,
    io: {
      platform: 'win32' as NodeJS.Platform,
      env,
      home: 'C:\\Users\\me',
      out: (l: string) => out.push(l),
      err: (l: string) => err.push(l),
      runService: (c: any) => (
        ran.push(c), c.args.includes(fail) ? { status: 1, stdout: '', stderr: 'Access is denied.' } : { status: 0, stdout: '', stderr: '' }
      ),
      stopService: (c: any) => stopped.push(c),
    },
  };
}

/** Runs `fn` with this process in a fresh folder: a Windows path spelled on this POSIX machine is a relative name. */
async function inScratch(fn: () => Promise<void>) {
  const cwd = process.cwd();
  process.chdir(tmp('win-cli-'));
  try {
    await fn();
  } finally {
    process.chdir(cwd);
  }
}

test('install on Windows registers the task, stops an earlier Host and starts this one; uninstall stops and deletes it', () =>
  inScratch(async () => {
    const dir = 'C:\\Users\\me\\AppData\\Local\\mopilot-host';
    const r = windowsIo({ Path: 'C:\\Windows', USERNAME: 'me', USERDOMAIN: 'PC', SHELL: '/usr/bin/bash' });
    assert.equal(await main(['install', '--data-dir', dir], r.io), 0, r.err.join('\n'));
    assert.deepEqual(
      r.ran.map((c) => [c.bin, c.args[0]]),
      [
        ['schtasks.exe', '/Create'],
        ['powershell.exe', '-NoProfile'],
        ['schtasks.exe', '/Run'],
        ['powershell.exe', '-NoProfile'],
      ],
    );
    assert.match(r.ran[3].args.at(-1) as string, /\.State -ne 'Running'/);
    assert.match(r.out.join('\n'), /^Wrote .*task\.xml\nStarted the scheduled task "MoPilot Host"$/);
    // the task carries the PATH under one name, not the login shell's (a Git Bash one would be in /c/… spelling)
    const xml = fs
      .readFileSync(r.ran[0].args.at(-1) as string)
      .subarray(2)
      .toString('utf16le');
    assert.match(xml, /\$env:PATH='C:\\Windows[;:]/);
    const u = windowsIo({ USERNAME: 'me' });
    assert.equal(await main(['uninstall', '--data-dir', dir], u.io), 0, u.err.join('\n'));
    assert.equal(u.stopped[0].bin, 'powershell.exe');
    assert.match(u.stopped[0].args.at(-1) as string, /\/Delete \/F \/TN 'MoPilot Host'/);
  }));

test('B: a Windows install the system refuses fails with its reason; one with no Windows user to run as is refused before anything', () =>
  inScratch(async () => {
    const dir = 'C:\\d';
    const r = windowsIo({ USERNAME: 'me' }, '/Create');
    assert.equal(await main(['install', '--data-dir', dir], r.io), 1);
    assert.deepEqual(r.err, ['schtasks.exe failed (1): Access is denied.']);
    assert.equal(r.ran.length, 1, 'nothing after the failure');
    const n = windowsIo({});
    assert.equal(await main(['install', '--data-dir', dir], n.io), 1);
    assert.match(n.err[0], /Could not read the Windows user/);
    assert.equal(n.ran.length, 0);
  }));

test('install in WSL: the facts are asked, then one shell registers and starts the task', async () => {
  const dir = tmp('wsl-cli-');
  const ran: any[] = [];
  const out: string[] = [];
  const io = {
    platform: 'linux' as NodeJS.Platform,
    wsl: true,
    env: { PATH: '/usr/bin' },
    home: '/home/me',
    out: (l: string) => out.push(l),
    err: () => undefined,
    runService: (c: any) => (
      ran.push(c), { status: 0, stdout: c.args[1].startsWith('wslpath -w /') ? '\\\\wsl.localhost\\Ubuntu\\\nPC\\me\n' : '', stderr: '' }
    ),
    stopService: (c: any) => ran.push(c),
  };
  assert.equal(await main(['install', '--data-dir', dir], io), 0);
  assert.equal(ran.length, 2);
  assert.match(ran[1].args[1], /\/Create \/F \/TN 'MoPilot Host \(WSL Ubuntu\)'/);
  // the task runs the Host as the user who installed it, not the distribution's default user
  const xml = fs
    .readFileSync(path.join(dir, 'service', 'task.xml'))
    .subarray(2)
    .toString('utf16le');
  assert.match(xml, new RegExp(`-u '${os.userInfo().username}' --exec`));
  assert.match(out.join('\n'), /Started the scheduled task "MoPilot Host \(WSL Ubuntu\)"/);
  // uninstall without the facts (interop gone) still ends the run there
  const noFacts = { ...io, runService: () => ({ status: 1, stdout: '', stderr: '' }) };
  ran.length = 0;
  assert.equal(await main(['uninstall', '--data-dir', dir], noFacts), 0);
  assert.match(ran[0].args[1], /run\.pid/);
  assert.doesNotMatch(ran[0].args[1], /schtasks/, 'no task is named when the distribution cannot be read');
});

test('loginShellPath on Windows is the PATH it was given: no login shell is asked', () => {
  assert.equal(
    loginShellPath({ env: { SHELL: '/usr/bin/bash', PATH: 'C:\\x' }, platform: 'win32', spawn: () => assert.fail('spawned') }),
    'C:\\x',
  );
  assert.equal(loginShellPath({ env: { SHELL: '/usr/bin/bash' }, platform: 'win32', spawn: () => assert.fail('spawned') }), '');
});

test('an update is unpacked by the system tar on Windows, never one a PATH finds first', () => {
  assert.equal(tarBin('win32', { SystemRoot: 'D:\\Win' }), 'D:\\Win\\System32\\tar.exe');
  assert.equal(tarBin('win32', { SYSTEMROOT: 'E:\\W' }), 'E:\\W\\System32\\tar.exe');
  assert.equal(tarBin('win32', {}), 'C:\\Windows\\System32\\tar.exe');
  assert.equal(tarBin('linux', {}), 'tar');
  assert.equal(tarBin(), process.platform === 'win32' ? tarBin('win32', process.env) : 'tar');
});

test('git hooks on Windows point at a folder under the system folder, which no user or repository can make; elsewhere at /dev/null', () => {
  assert.equal(noHooksPath('win32', { SystemRoot: 'D:\\Win' }), 'D:\\Win\\System32\\mopilot-host-no-hooks');
  assert.equal(noHooksPath('win32', { SYSTEMROOT: 'E:\\W' }), 'E:\\W\\System32\\mopilot-host-no-hooks');
  assert.equal(noHooksPath('win32', {}), 'C:\\Windows\\System32\\mopilot-host-no-hooks');
  assert.equal(noHooksPath('linux', {}), '/dev/null');
  assert.deepEqual(Object.fromEntries(gitHardening('win32', {}))['core.hooksPath'], 'C:\\Windows\\System32\\mopilot-host-no-hooks');
  assert.deepEqual(GIT_HARDENING, gitHardening());
  assert.ok(Object.isFrozen(GIT_HARDENING));
});

test('the org-key helper on a Windows Host takes a pipe of its own with a name no one can guess; it is never removed as a file', async () => {
  const bytes = (n: number) => Buffer.alloc(n, 0xab);
  const helper = createOrgKeyHelper({ dir: '\\\\.\\pipe\\', leaseOf: () => null, randomBytes: bytes });
  const pipe = helper.env('id', 60_000).MOPILOT_ORG_KEY_SOCKET ?? Object.values(helper.env('id', 60_000))[0];
  assert.equal(pipe, `\\\\.\\pipe\\mopilot-org-key-${process.pid}-${'ab'.repeat(8)}`);
  // on this POSIX machine the pipe's name is a relative socket path: listen where nothing else lives
  const cwd = process.cwd();
  process.chdir(tmp('orgkey-pipe-'));
  try {
    await helper.listen();
    helper.close();
  } finally {
    process.chdir(cwd);
  }
});

test('a Windows Host has no opener: nothing on PATH or in BROWSER (a .cmd would hand a link\u2019s & to cmd.exe); the links file still works', () =>
  inScratch(async () => {
    // a Windows data dir, which on this POSIX machine is one relative name in the scratch folder
    const dataDir = 'C:\\Users\\me\\AppData\\Local\\mopilot-host';
    const opener = createOpener({ dataDir, platform: 'win32' });
    const dir = path.win32.join(dataDir, 'opener');
    assert.deepEqual(fs.readdirSync(dir), []);
    assert.deepEqual(opener.env({ PATH: 'C:\\x', A: '1' }), { PATH: 'C:\\x', A: '1' });
    assert.equal(opener.env({})[OPENED_ENV], undefined);
    assert.deepEqual(opener.take(), []);
    assert.equal(OPENER_NAMES.includes('open'), true);
  }));

test('the app tunnels to a Windows Host at its loopback port, and to no other address', () => {
  for (const ok of ['127.0.0.1:1', '127.0.0.1:52000', '127.0.0.1:65535', '/home/me/.local/share/mopilot-host/host.sock'])
    assert.equal(validSocketPath(ok), true, ok);
  for (const bad of ['127.0.0.1:0', '127.0.0.1:65536', '127.0.0.1:070', '10.0.0.1:22', 'localhost:5000', '127.0.0.1:', '\\\\.\\pipe\\x'])
    assert.equal(validSocketPath(bad), false, bad);
});

test('the app starts a WSL Host through its own install (its Windows task), any other Linux through systemd', () => {
  const linux = startCommand('Linux');
  assert.match(
    linux,
    /^if \{ \[ -e \/proc\/sys\/fs\/binfmt_misc\/WSLInterop \] \|\| \[ -e \/proc\/sys\/fs\/binfmt_misc\/WSLInterop-late \]; \} && wslpath -w \/ >\/dev\/null 2>&1; then if \[ -e "\$HOME\/\.mopilot-host\/current\/host\/bin\/mopilot-host\.mjs" \]; then .* install; else mopilot-host install; fi >\/dev\/null; else systemctl --user daemon-reload && systemctl --user enable mopilot-host && systemctl --user restart mopilot-host; fi$/,
  );
  // the shell reads it: a machine without WSL takes the systemd branch
  const r = spawnSync('/bin/sh', ['-n', '-c', linux]);
  assert.equal(r.status, 0, String(r.stderr));
});

test('runCommand: a command that prints nothing says nothing', () => {
  assert.deepEqual(runCommand({ bin: '/bin/sh', args: ['-c', 'exit 0'] }), { status: 0, stdout: '', stderr: '' });
});
