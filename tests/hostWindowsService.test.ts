// A Windows or WSL Host's service (host/src/windowsService.mjs, install.mjs): the Scheduled Task's XML, the PowerShell loop, the WSL run script that takes over from the run before it (run for real under sh with a fake Host), and the scripts that start and stop them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  WSL_FACTS_SCRIPT,
  renderTask,
  startedCheckScript,
  taskBytes,
  taskName,
  windowsLoop,
  windowsStopScript,
  wslFactsOf,
  wslInterop,
  wslLoop,
  wslRunScript,
  wslStartScript,
  wslStopScript,
  // @ts-ignore: plain ESM without declarations
} from '../host/src/windowsService.mjs';
// @ts-ignore: plain ESM without declarations
import { installUnit, renderUnit, stopCommand, uninstallUnit } from '../host/src/install.mjs';
// @ts-ignore: plain ESM without declarations
import { WSL_INTEROP_FILES, WSL_INTEROP_TEST } from '../shared/host/wsl.mjs';

const tmp = (p: string) => fs.mkdtempSync(path.join(os.tmpdir(), p));

test('the task runs PowerShell hidden at this user logon, unelevated, never stopped for time or battery, one at a time', () => {
  const xml = renderTask({ userId: 'PC\\Me & You', script: "while ($true) { & 'a' }" });
  assert.match(xml, /<LogonTrigger><Enabled>true<\/Enabled><UserId>PC\\Me &amp; You<\/UserId><\/LogonTrigger>/);
  assert.match(xml, /<LogonType>InteractiveToken<\/LogonType><RunLevel>LeastPrivilege<\/RunLevel>/);
  assert.match(xml, /<ExecutionTimeLimit>PT0S<\/ExecutionTimeLimit>/);
  assert.match(xml, /<MultipleInstancesPolicy>IgnoreNew<\/MultipleInstancesPolicy>/);
  assert.match(xml, /<StopIfGoingOnBatteries>false<\/StopIfGoingOnBatteries>/);
  assert.match(
    xml,
    /<Command>powershell\.exe<\/Command><Arguments>-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -Command "while \(\$true\) \{ &amp; 'a' \}"<\/Arguments>/,
  );
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-16"\?>/);
  // the file is what the declaration says: UTF-16 with its byte order mark
  const bytes = taskBytes(xml);
  assert.deepEqual([...bytes.subarray(0, 2)], [0xff, 0xfe]);
  assert.equal(bytes.subarray(2).toString('utf16le'), xml);
});

test('the Windows loop: supervised, the installing PATH (quotes dropped) and port, the Host logged and started again while the task is registered', () => {
  const script = windowsLoop({
    name: 'MoPilot Host',
    nodePath: 'C:\\Program Files\\nodejs\\node.exe',
    binPath: "C:\\Users\\O'Neil\\.mopilot-host\\host\\bin\\mopilot-host.mjs",
    dataDir: 'C:\\Users\\me\\AppData\\Local\\mopilot-host',
    env: { PATH: 'C:\\Windows;"C:\\Program Files\\Git\\cmd"', MOPILOT_HOST_PORT: '41000' },
  });
  assert.equal(
    script,
    "$env:MOPILOT_HOST_SUPERVISED='1'; $env:PATH='C:\\Windows;C:\\Program Files\\Git\\cmd'; $env:MOPILOT_HOST_PORT='41000'; while ($null -ne (Get-ScheduledTask -TaskName 'MoPilot Host' -ErrorAction SilentlyContinue)) { & 'C:\\Program Files\\nodejs\\node.exe' 'C:\\Users\\O''Neil\\.mopilot-host\\host\\bin\\mopilot-host.mjs' 'serve' '--data-dir' 'C:\\Users\\me\\AppData\\Local\\mopilot-host' 2>&1 | ForEach-Object ToString | Out-File -FilePath 'C:\\Users\\me\\AppData\\Local\\mopilot-host\\host.log' -Append -Encoding utf8; Start-Sleep -Seconds 3 }",
  );
  assert.doesNotMatch(windowsLoop({ name: 'n', nodePath: 'n', binPath: 'b', dataDir: 'd', env: {} }), /\$env:(PATH|MOPILOT_HOST_PORT)/);
});

test('PowerShell ends a quoted word at a typographic single quote too: each is doubled, never left to end it', () => {
  const script = windowsLoop({
    name: 'n',
    nodePath: 'C:\\Users\\O\u2019Brien\\node.exe',
    binPath: 'b\u2018\u201a\u201b',
    dataDir: 'd',
    env: {},
  });
  assert.match(script, /& 'C:\\Users\\O\u2019\u2019Brien\\node\.exe' 'b\u2018\u2018\u201a\u201a\u201b\u201b'/);
});

test('B: a value with a double quote or a control character cannot go into the task and is refused, never cut', () => {
  for (const bad of ['C:\\a"b', 'C:\\a\u201cb', 'C:\\a\nb', 'C:\\a\u0007'])
    assert.throws(
      () => windowsLoop({ name: 'n', nodePath: bad, binPath: 'b', dataDir: 'd', env: {} }),
      /The path of node has a double quote/,
    );
  assert.throws(() => windowsLoop({ name: 'n', nodePath: 'n', binPath: 'b"', dataDir: 'd', env: {} }), /An argument has/);
  assert.throws(() => wslRunScript({ nodePath: '/n\nx', binPath: 'b', dataDir: '/d', env: {}, unitFile: '/u' }), /control character/);
});

test('the WSL loop runs the distribution own script through wsl.exe as the installing user, again whenever WSL ends it, while the task is registered', () => {
  assert.equal(
    wslLoop({
      name: 'MoPilot Host (WSL Ubuntu-24.04)',
      distro: 'Ubuntu-24.04',
      user: 'bob',
      runScript: '/home/bob/.local/share/mopilot-host/service/run.sh',
    }),
    "while ($null -ne (Get-ScheduledTask -TaskName 'MoPilot Host (WSL Ubuntu-24.04)' -ErrorAction SilentlyContinue)) { & wsl.exe -d 'Ubuntu-24.04' -u 'bob' --exec /bin/sh '/home/bob/.local/share/mopilot-host/service/run.sh'; Start-Sleep -Seconds 3 }",
  );
});

test('after starting the task, install checks Windows really runs it: a user not signed in to Windows gets it at their next sign-in, said as such', () => {
  assert.equal(
    startedCheckScript('MoPilot Host'),
    "Start-Sleep -Seconds 2; if ((Get-ScheduledTask -TaskName 'MoPilot Host').State -ne 'Running') { [Console]::Error.WriteLine('The task is registered but Windows did not start it: it runs while this user is signed in to Windows, and starts at their next sign-in.'); exit 1 }",
  );
});

test('task names: one for Windows, one per distribution', () => {
  assert.equal(taskName(), 'MoPilot Host');
  assert.equal(taskName('Debian'), 'MoPilot Host (WSL Debian)');
});

test('WSL is told by its interop files, either name', () => {
  assert.equal(wslInterop({ exists: () => false }), false);
  for (const f of WSL_INTEROP_FILES) assert.equal(wslInterop({ exists: (p: string) => p === f }), true, f);
  assert.equal(typeof wslInterop(), 'boolean');
  assert.equal(
    WSL_INTEROP_TEST,
    '{ [ -e /proc/sys/fs/binfmt_misc/WSLInterop ] || [ -e /proc/sys/fs/binfmt_misc/WSLInterop-late ]; } && wslpath -w / >/dev/null 2>&1',
  );
});

test('WSL facts: the distribution from its root as Windows names it, this Windows user, and paths as Windows reaches them', () => {
  const f: any = wslFactsOf('\\\\wsl.localhost\\Ubuntu\\\r\nDESKTOP-1\\Jane Doe\r\n');
  assert.equal(f.distro, 'Ubuntu');
  assert.equal(f.userId, 'DESKTOP-1\\Jane Doe');
  assert.equal(f.windowsPath('/home/jane/x/task.xml'), '\\\\wsl.localhost\\Ubuntu\\home\\jane\\x\\task.xml');
  assert.equal(wslFactsOf('\\\\wsl$\\Debian\ncorp\\me')?.distro, 'Debian');
  for (const bad of ['', 'C:\\\nme\\x', '\\\\wsl.localhost\\Ubuntu\\\nnobody', '\\\\wsl.localhost\\Ubuntu\\'])
    assert.equal(wslFactsOf(bad), null, JSON.stringify(bad));
});

test('the Windows stop ends the task and the Host whose pid the lock holds, a node only; with remove it also deletes the task', () => {
  assert.equal(
    windowsStopScript({ name: 'MoPilot Host', lockPath: 'C:\\d\\host.lock' }),
    "schtasks.exe /End /TN 'MoPilot Host' 2>&1 | Out-Null; $p = Get-Content -LiteralPath 'C:\\d\\host.lock' -ErrorAction SilentlyContinue; if ($p) { Get-Process -Id $p -ErrorAction SilentlyContinue | Where-Object ProcessName -eq 'node' | Stop-Process -Force }",
  );
  assert.match(
    windowsStopScript({ name: 'MoPilot Host', lockPath: 'l', remove: true }),
    /; schtasks\.exe \/Delete \/F \/TN 'MoPilot Host' 2>&1 \| Out-Null$/,
  );
});

/**
 * A folder of fake Windows programs (and systemctl) on PATH, each logging its arguments; `wslpath -u` names no program, so the scripts fall
 * back to the name. schtasks answers as Windows does (seen on Windows 11): `/End` and `/Run` of a task that is not registered fail, and
 * `/End` of a registered one succeeds whether it runs or not.
 */
function fakeWindows() {
  const bin = tmp('fakewin-');
  const log = path.join(bin, 'calls.log');
  const registered = path.join(bin, 'registered');
  for (const name of ['schtasks.exe', 'whoami.exe', 'powershell.exe', 'systemctl'])
    fs.writeFileSync(
      path.join(bin, name),
      `#!/bin/sh\nprintf '%s\\n' "${name} $*" >> '${log}'\n[ "${name}" = whoami.exe ] && printf '%s\\n' 'PC\\me'\n[ "$1" = /Run ] && [ -n "$FAIL_RUN" ] && exit 3\n[ "$1" = /Create ] && [ -n "$FAIL_CREATE" ] && exit 4\n[ "${name}" = schtasks.exe ] && [ "$1" = /Create ] && touch '${registered}'\n[ "${name}" = schtasks.exe ] && { [ "$1" = /End ] || [ "$1" = /Run ]; } && [ ! -e '${registered}' ] && exit 1\n[ "${name}" = powershell.exe ] && [ -n "$NOT_RUNNING" ] && exit 1\n[ "${name}" = systemctl ] && [ -n "$FAIL_SYSTEMCTL" ] && exit 1\nexit 0\n`,
      { mode: 0o755 },
    );
  fs.writeFileSync(
    path.join(bin, 'wslpath'),
    `#!/bin/sh\n[ "$1" = -w ] && { printf '%s\\n' '\\\\wsl.localhost\\Test\\'; exit 0; }\nprintf '%s\\n' /nowhere/x\n`,
    { mode: 0o755 },
  );
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  const sh = (script: string, extra: Record<string, string> = {}) =>
    spawnSync('/bin/sh', ['-c', script], { env: { ...env, ...extra }, encoding: 'utf8' });
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []);
  return { sh, calls };
}

/** A data dir whose service folder holds a run script that only sleeps, started: the run an earlier install left. */
function earlierRun() {
  const dataDir = tmp('wsl-run-');
  fs.mkdirSync(path.join(dataDir, 'service'));
  const script = path.join(dataDir, 'service', 'run.sh');
  // stays a shell running the script (never `exec`s away, which would change its /proc cmdline) and says when it is up, so the start script
  // finds it as the run it is whatever the machine's load
  fs.writeFileSync(script, "trap 'kill $c 2>/dev/null; exit 0' TERM\necho ready\nsleep 30 >/dev/null 2>&1 &\nc=$!\nwait\n");
  const run = spawn('/bin/sh', [script]);
  const ready = new Promise((r) => run.stdout.once('data', r));
  // after a WSL restart the same pid can be anything: here an unrelated process
  const other = spawn('sleep', ['30']);
  return {
    dataDir,
    run,
    other,
    ready,
    gone: (p: any) => new Promise((r) => (p.exitCode !== null || p.signalCode ? r(undefined) : p.once('exit', r))),
  };
}

// the start and stop scripts find the earlier run in /proc, which only Linux (WSL's own) has
test('WSL start: registers the task, then stops the run an earlier install left (never a process its pid now names), retires a systemd unit, runs and checks the task', {
  skip: process.platform !== 'linux',
}, async () => {
  const w = fakeWindows();
  const e = earlierRun();
  const unit = path.join(e.dataDir, 'mopilot-host.service');
  fs.writeFileSync(unit, '[Unit]\n');
  fs.writeFileSync(path.join(e.dataDir, 'service', 'run.pid'), String(e.run.pid));
  await e.ready;
  const r = w.sh(
    wslStartScript({ name: "MoPilot Host (WSL Te'st)", dataDir: e.dataDir, taskFile: '\\\\wsl.localhost\\Test\\t.xml', systemdUnit: unit }),
  );
  assert.equal(r.status, 0, r.stderr);
  const calls = w.calls();
  assert.deepEqual(calls.slice(0, 4), [
    "schtasks.exe /Create /F /TN MoPilot Host (WSL Te'st) /XML \\\\wsl.localhost\\Test\\t.xml",
    "schtasks.exe /End /TN MoPilot Host (WSL Te'st)",
    'systemctl --user disable --now mopilot-host',
    "schtasks.exe /Run /TN MoPilot Host (WSL Te'st)",
  ]);
  assert.match(
    calls[4],
    /^powershell\.exe -NoProfile -NonInteractive -Command Start-Sleep -Seconds 2; if \(\(Get-ScheduledTask -TaskName 'MoPilot Host \(WSL Te''st\)'\)\.State -ne 'Running'\)/,
  );
  assert.equal(fs.existsSync(unit), false, 'the old unit is gone');
  assert.equal(fs.existsSync(path.join(e.dataDir, 'service', 'run.pid')), false);
  await e.gone(e.run);
  // a pid that names another process is left alone
  fs.writeFileSync(path.join(e.dataDir, 'service', 'run.pid'), String(e.other.pid));
  assert.equal(w.sh(wslStopScript({ name: null, dataDir: e.dataDir, systemdUnit: unit })).status, 0);
  assert.equal(e.other.exitCode, null);
  assert.equal(e.other.signalCode, null);
  e.other.kill();
});

test('B: a task Windows refuses to run, or does not start, fails the WSL start with what Windows said', () => {
  const unit = '/nowhere/mopilot-host.service';
  const refused = fakeWindows().sh(wslStartScript({ name: 'n', dataDir: tmp('wsl-fail-'), taskFile: 't', systemdUnit: unit }), {
    FAIL_RUN: '1',
  });
  assert.notEqual(refused.status, 0);
  const idle = fakeWindows();
  const notRunning = idle.sh(wslStartScript({ name: 'n', dataDir: tmp('wsl-idle-'), taskFile: 't', systemdUnit: unit }), {
    NOT_RUNNING: '1',
  });
  assert.notEqual(notRunning.status, 0);
});

test('WSL start on a machine whose Host a systemd unit runs and that has no task yet: registers, retires the unit, runs and checks the task', () => {
  const w = fakeWindows();
  const dataDir = tmp('wsl-first-');
  const unit = path.join(dataDir, 'mopilot-host.service');
  fs.writeFileSync(unit, '[Unit]\n');
  const r = w.sh(wslStartScript({ name: 'n', dataDir, taskFile: 't', systemdUnit: unit }));
  // stopping first ended a task that did not exist yet, which Windows refuses, so this move never got as far as registering one
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(w.calls().slice(0, 4), [
    'schtasks.exe /Create /F /TN n /XML t',
    'schtasks.exe /End /TN n',
    'systemctl --user disable --now mopilot-host',
    'schtasks.exe /Run /TN n',
  ]);
  assert.equal(fs.existsSync(unit), false, 'the unit goes once the task that replaces it is registered');
});

test('B: a task Windows refuses to register stops nothing: the systemd unit and the earlier run stay, so a WSL restart still starts the Host', () => {
  const w = fakeWindows();
  const dataDir = tmp('wsl-refused-');
  fs.mkdirSync(path.join(dataDir, 'service'));
  fs.writeFileSync(path.join(dataDir, 'service', 'run.pid'), '12345');
  const unit = path.join(dataDir, 'mopilot-host.service');
  fs.writeFileSync(unit, '[Unit]\n');
  const r = w.sh(wslStartScript({ name: 'n', dataDir, taskFile: 't', systemdUnit: unit }), { FAIL_CREATE: '1' });
  assert.notEqual(r.status, 0);
  assert.deepEqual(w.calls(), ['schtasks.exe /Create /F /TN n /XML t'], 'nothing is stopped before the task is registered');
  assert.equal(fs.existsSync(unit), true, 'the unit that starts the Host now is kept');
  assert.equal(fs.readFileSync(path.join(dataDir, 'service', 'run.pid'), 'utf8'), '12345');
});

test('B: a systemd unit that cannot be retired after the task is registered is kept, and the start fails before running the task', () => {
  const w = fakeWindows();
  const dataDir = tmp('wsl-systemctl-');
  const unit = path.join(dataDir, 'mopilot-host.service');
  fs.writeFileSync(unit, '[Unit]\n');
  const r = w.sh(wslStartScript({ name: 'n', dataDir, taskFile: 't', systemdUnit: unit }), { FAIL_SYSTEMCTL: '1' });
  assert.notEqual(r.status, 0);
  assert.deepEqual(w.calls(), [
    'schtasks.exe /Create /F /TN n /XML t',
    'schtasks.exe /End /TN n',
    'systemctl --user disable --now mopilot-host',
  ]);
  assert.equal(fs.existsSync(unit), true, 'whatever starts the Host after a restart, the task or the unit, is still there');
});

test('WSL stop with remove ends and deletes the task; one whose name is unknown touches no task at all; with nothing running it still succeeds', () => {
  const w = fakeWindows();
  const unit = '/nowhere/mopilot-host.service';
  const r = w.sh(wslStopScript({ name: 'MoPilot Host (WSL Test)', dataDir: tmp('wsl-stop-'), systemdUnit: unit, remove: true }));
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(w.calls(), ['schtasks.exe /End /TN MoPilot Host (WSL Test)', 'schtasks.exe /Delete /F /TN MoPilot Host (WSL Test)']);
  const unnamed = fakeWindows();
  assert.equal(unnamed.sh(wslStopScript({ name: null, dataDir: tmp('wsl-stop-'), systemdUnit: unit, remove: true })).status, 0);
  assert.deepEqual(unnamed.calls(), [], 'never the plain name, which is the Windows Host’s task');
});

test('WSL facts are read by the script as WSL answers them', () => {
  const r = fakeWindows().sh(WSL_FACTS_SCRIPT);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual({ ...wslFactsOf(r.stdout), windowsPath: undefined }, { distro: 'Test', userId: 'PC\\me', windowsPath: undefined });
});

/** Waits until `check` holds, or fails after `ms`. */
async function until(check: () => boolean, ms = 8000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
}

// the run script finds the run before it in /proc, which only Linux (WSL's own) has
test('the WSL run script runs the Host supervised, and a newer run takes over: the older one and its Host end', {
  skip: process.platform !== 'linux',
}, async () => {
  const dataDir = tmp('wsl-run-');
  fs.mkdirSync(path.join(dataDir, 'service'));
  const unitFile = path.join(dataDir, 'service', 'task.xml');
  fs.writeFileSync(unitFile, 'x');
  // a fake Host: says it started (with its env), then lives until killed
  const fakeHost = path.join(dataDir, 'fake-host.cjs');
  fs.writeFileSync(
    fakeHost,
    "console.log(['start', process.env.MOPILOT_HOST_SUPERVISED, process.env.PATH, ...process.argv.slice(2)].join(' ')); setInterval(() => {}, 1000);\n",
  );
  const script = path.join(dataDir, 'service', 'run.sh');
  fs.writeFileSync(
    script,
    wslRunScript({ nodePath: process.execPath, binPath: fakeHost, dataDir, env: { PATH: '/usr/bin:/bin' }, unitFile }),
  );
  const log = path.join(dataDir, 'host.log');
  const starts = () =>
    fs.existsSync(log)
      ? fs
          .readFileSync(log, 'utf8')
          .split('\n')
          .filter((l) => l.startsWith('start'))
      : [];
  const hosts = () =>
    spawnSync('pgrep', ['-f', `${fakeHost} serve`], { encoding: 'utf8' })
      .stdout.trim()
      .split('\n')
      .filter(Boolean);
  const first = spawn('/bin/sh', [script], { stdio: 'ignore' });
  await until(() => starts().length === 1);
  assert.equal(starts()[0], `start 1 /usr/bin:/bin serve --data-dir ${dataDir}`);
  assert.equal(fs.readFileSync(path.join(dataDir, 'service', 'run.pid'), 'utf8').trim(), String(first.pid));
  const second = spawn('/bin/sh', [script], { stdio: 'ignore' });
  await new Promise((r) => first.once('exit', r));
  await until(() => starts().length === 2);
  assert.equal(fs.readFileSync(path.join(dataDir, 'service', 'run.pid'), 'utf8').trim(), String(second.pid));
  // the first run's Host went with it: one fake Host is left
  await until(() => hosts().length === 1);
  // uninstall removes the task file and ends the run: its Host goes too
  fs.rmSync(unitFile);
  second.kill('SIGTERM');
  await new Promise((r) => second.once('exit', r));
  await until(() => hosts().length === 0);
});

const facts = {
  userId: 'PC\\me',
  distro: 'Ubuntu',
  user: 'bob',
  windowsPath: (p: string) => `\\\\wsl.localhost\\Ubuntu${p.replace(/\//g, '\\')}`,
};

test('install on Windows: the task file (UTF-16) in the data dir, then register it, stop an earlier Host, start this one', () => {
  // a Windows data dir spelled on this POSIX test machine is a relative name: run where nothing else lives
  const cwd = process.cwd();
  process.chdir(tmp('win-install-'));
  try {
    const dataDir = 'C:\\Users\\me\\AppData\\Local\\mopilot-host';
    const o = {
      platform: 'win32',
      home: 'C:\\Users\\me',
      env: { PATH: 'C:\\n' },
      nodePath: 'C:\\n\\node.exe',
      binPath: 'C:\\h\\bin\\mopilot-host.mjs',
      dataDir,
      task: { userId: 'PC\\me' },
    };
    const out: any = installUnit(o as any);
    assert.equal(out.file, 'C:\\Users\\me\\AppData\\Local\\mopilot-host\\service\\task.xml');
    assert.equal(out.daemon, false);
    assert.equal(out.start, 'Started the scheduled task "MoPilot Host"');
    assert.deepEqual(out.commands[0], { bin: 'schtasks.exe', args: ['/Create', '/F', '/TN', 'MoPilot Host', '/XML', out.file] });
    assert.equal(out.commands[1].bin, 'powershell.exe');
    assert.match(out.commands[1].args.at(-1), /schtasks\.exe \/End .*'C:\\Users\\me\\AppData\\Local\\mopilot-host\\host\.lock'/);
    assert.doesNotMatch(out.commands[1].args.at(-1), /Delete/);
    assert.deepEqual(out.commands[2], { bin: 'schtasks.exe', args: ['/Run', '/TN', 'MoPilot Host'] });
    assert.equal(out.commands[3].bin, 'powershell.exe');
    assert.match(out.commands[3].args.at(-1), /Get-ScheduledTask -TaskName 'MoPilot Host'\)\.State -ne 'Running'/);
    assert.match(
      fs.readFileSync(out.file).subarray(2).toString('utf16le'),
      /<UserId>PC\\me<\/UserId>[\s\S]*Get-ScheduledTask -TaskName 'MoPilot Host'[\s\S]*'--data-dir' 'C:\\Users/,
    );
    assert.equal(renderUnit({ ...o, task: undefined } as any).text, '', 'without the facts only the place is known');
    assert.throws(() => installUnit({ ...o, task: undefined } as any), /Windows user/);
    const stop = stopCommand(o as any);
    assert.equal(stop.bin, 'powershell.exe');
    assert.match(stop.args.at(-1) as string, /\/Delete \/F \/TN 'MoPilot Host'/);
    assert.deepEqual(uninstallUnit(o as any), { file: out.file, existed: true });
    assert.equal(fs.existsSync(out.file), false);
    assert.equal(fs.existsSync('C:\\Users\\me\\AppData\\Local\\mopilot-host\\service'), false);
    assert.ok(fs.existsSync(process.cwd()), 'nothing but the task folder went');
  } finally {
    process.chdir(cwd);
  }
});

test('install in WSL: the task file and the run script in the data dir, one shell that registers, stops and starts the task', () => {
  const dataDir = tmp('wsl-install-');
  fs.writeFileSync(path.join(dataDir, 'keep'), 'x');
  const o = {
    platform: 'linux',
    wsl: true,
    home: '/home/me',
    env: { PATH: '/usr/bin' },
    nodePath: '/n/node',
    binPath: '/h/bin/mopilot-host.mjs',
    dataDir,
    task: facts,
  };
  const out: any = installUnit(o as any);
  assert.equal(out.file, path.join(dataDir, 'service', 'task.xml'));
  assert.equal(out.start, 'Started the scheduled task "MoPilot Host (WSL Ubuntu)"');
  assert.equal(out.commands.length, 1);
  assert.equal(out.commands[0].bin, '/bin/sh');
  assert.match(out.commands[0].args[1], /\/Create \/F \/TN 'MoPilot Host \(WSL Ubuntu\)' \/XML '\\\\wsl\.localhost\\Ubuntu\\/);
  // an install before WSL tasks wrote a systemd unit (XDG_CONFIG_HOME, else ~/.config): retired here
  assert.match(out.commands[0].args[1], /'\/home\/me\/\.config\/systemd\/user\/mopilot-host\.service'/);
  const xml = fs.readFileSync(out.file).subarray(2).toString('utf16le');
  assert.match(xml, /wsl\.exe -d 'Ubuntu' -u 'bob' --exec \/bin\/sh '[^']*\/service\/run\.sh'/);
  const run = path.join(dataDir, 'service', 'run.sh');
  assert.match(fs.readFileSync(run, 'utf8'), /^#!\/bin\/sh\n/);
  assert.equal(fs.statSync(run).mode & 0o777, 0o700);
  const stop = stopCommand(o as any);
  assert.equal(stop.bin, '/bin/sh');
  assert.match(stop.args[1], /\/Delete \/F \/TN 'MoPilot Host \(WSL Ubuntu\)'/);
  // a stop without the facts still ends the run in the distribution, and names no task: the plain name is the Windows Host's
  const unnamed = stopCommand({ ...o, task: undefined } as any).args[1];
  assert.match(unnamed, /run\.pid/);
  assert.doesNotMatch(unnamed, /schtasks/);
  assert.deepEqual(uninstallUnit(o as any), { file: out.file, existed: true });
  assert.equal(fs.existsSync(path.join(dataDir, 'service')), false);
  assert.ok(fs.existsSync(path.join(dataDir, 'keep')), 'the rest of the data dir stays');
});

test('a WSL uninstall that names no platform takes this machine’s; a run script without a PATH keeps the one it is started with', () => {
  const dataDir = tmp('wsl-noplat-');
  fs.mkdirSync(path.join(dataDir, 'service'));
  fs.writeFileSync(path.join(dataDir, 'service', 'task.xml'), 'x');
  assert.deepEqual(uninstallUnit({ wsl: true, dataDir, nodePath: '/n', binPath: '/b' } as any), {
    file: path.join(dataDir, 'service', 'task.xml'),
    existed: true,
  });
  assert.doesNotMatch(wslRunScript({ nodePath: '/n', binPath: '/b', dataDir: '/d', env: {}, unitFile: '/u' }), /export PATH=/);
});
