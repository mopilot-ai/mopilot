// `install`: renders and writes the service unit that restarts the Host (a systemd user unit on Linux, a launchd plist on macOS, a Scheduled Task on Windows and in a WSL distribution, host/src/windowsService.mjs). A Mac that keeps the Host running after a restart runs it as a system daemon (shared/host/launchDaemon.mjs): `install` then writes no agent (two Hosts would fight over the data dir) and only says what the daemon needs (`daemonInfo`).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchdStart, launchdStop } from '../../shared/host/launchd.mjs';
import { DAEMON_PLIST } from '../../shared/host/launchDaemon.mjs';
import {
  renderTask,
  startedCheckScript,
  taskBytes,
  taskName,
  windowsLoop,
  windowsStopScript,
  wslLoop,
  wslRunScript,
  wslStartScript,
  wslStopScript,
} from './windowsService.mjs';

/**
 * What a Windows or WSL Host's task needs that only the machine can say: this Windows user, and in WSL the distribution and how Windows
 * reaches a path in it (windowsService.mjs `wslFactsOf`), and the distribution's user who installs (the task runs the Host as them).
 * @typedef {{ userId: string, distro?: string, windowsPath?: (p: string) => string, user?: string }} TaskFacts
 */

/**
 * Where a Windows or WSL Host keeps its task's files: in its data dir, which uninstall --purge removes with it. Joined in the platform's own
 * spelling, so the folder is the data dir's own on any machine that renders it.
 * @param {{ platform?: NodeJS.Platform, dataDir: string }} o
 */
const serviceDir = (o) => ((o.platform ?? process.platform) === 'win32' ? path.win32 : path.posix).join(o.dataDir, 'service');

/** Text that goes into a unit file is one line: a line break or another control character would start a new directive (systemd) or a new key (launchd). @param {string} name @param {string} value */
function oneLine(name, value) {
  if (/[\u0000-\u001f\u007f]/.test(value)) throw new Error(`${name} has a control character, which cannot go into the service unit.`);
  return value;
}

/** @param {string} s */
const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The unit runs with the PATH of the shell that installed it: a service starts with a minimal one, so `claude`, `codex` and the ACP
 * harnesses installed in a user's own folders would otherwise read as not installed on the Host.
 * @param {{ platform?: NodeJS.Platform, home?: string, env?: NodeJS.ProcessEnv, nodePath: string, binPath: string, dataDir: string, wsl?: boolean, task?: TaskFacts }} o
 * `wsl`: a WSL distribution that can start Windows programs, whose Host runs under a Windows task; `task`: what that task, or a Windows
 * Host's, needs (renderUnit without it says only where the unit is, which is all uninstall needs)
 * @returns {{ file: string, text: string, extra?: { file: string, text: string }[] }}
 */
export function renderUnit({
  platform = process.platform,
  home = os.homedir(),
  env = process.env,
  nodePath,
  binPath,
  dataDir,
  wsl = false,
  task,
}) {
  for (const [name, value] of /** @type {const} */ ([
    ['The path of node', nodePath],
    ['The path of the Host', binPath],
    ['The data folder', dataDir],
    ['PATH', env.PATH ?? ''],
  ]))
    oneLine(name, value);
  if (platform === 'win32' || wsl) {
    const dir = serviceDir({ platform, dataDir });
    const file = (platform === 'win32' ? path.win32 : path.posix).join(dir, 'task.xml');
    if (!task) return { file, text: '' };
    const name = taskName(task.distro);
    if (platform === 'win32')
      return { file, text: renderTask({ userId: task.userId, script: windowsLoop({ name, nodePath, binPath, dataDir, env }) }) };
    const runScript = path.posix.join(dir, 'run.sh');
    return {
      file,
      text: renderTask({
        userId: task.userId,
        script: wslLoop({ name, distro: /** @type {string} */ (task.distro), user: /** @type {string} */ (task.user), runScript }),
      }),
      extra: [{ file: runScript, text: wslRunScript({ nodePath, binPath, dataDir, env, unitFile: file }) }],
    };
  }
  if (platform === 'darwin') {
    // launchd keeps no journal: what the Host prints (a crash, a refusal) goes to a file next to its data, where `status` and an operator can read it
    const logFile = path.join(dataDir, 'host.log');
    const args = [nodePath, binPath, 'serve', '--data-dir', dataDir].map((a) => `    <string>${xml(a)}</string>`).join('\n');
    const text = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>ai.mopilot.host</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>EnvironmentVariables</key><dict><key>MOPILOT_HOST_SUPERVISED</key><string>1</string>${env.PATH ? `<key>PATH</key><string>${xml(env.PATH)}</string>` : ''}</dict>
  <key>StandardOutPath</key><string>${xml(logFile)}</string>
  <key>StandardErrorPath</key><string>${xml(logFile)}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict>
</plist>
`;
    return { file: path.join(home, 'Library', 'LaunchAgents', 'ai.mopilot.host.plist'), text };
  }
  const quote = (/** @type {string} */ a) => `"${a.replace(/(["\\])/g, '\\$1').replace(/[$%]/g, '$&$&')}"`;
  const text = `[Unit]
Description=MoPilot Host

[Service]
ExecStart=${[nodePath, binPath, 'serve', '--data-dir', dataDir].map(quote).join(' ')}
Environment=MOPILOT_HOST_SUPERVISED=1
${env.PATH ? `Environment=${quote(`PATH=${env.PATH}`)}\n` : ''}Restart=always
RestartSec=3

[Install]
WantedBy=default.target
`;
  return { file: path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'systemd', 'user', 'mopilot-host.service'), text };
}

/** One shell word for a path with spaces or quotes in it. @param {string} text */
const shellQuote = (text) => `'${text.replace(/'/g, "'\\''")}'`;

/** Whether this Mac runs the Host as a system daemon. @param {{ platform?: NodeJS.Platform, daemonPlist?: string }} o */
export const runsAsDaemon = ({ platform = process.platform, daemonPlist = DAEMON_PLIST }) =>
  platform === 'darwin' && fs.existsSync(daemonPlist);

/**
 * A Host the system daemon started removes the user's agent plist left from before it was turned on (a copied command turns it on
 * without the app's own clean-up), which would start a second Host at the next sign-in. Returns whether there was one.
 * @param {{ platform?: NodeJS.Platform, home?: string, env?: NodeJS.ProcessEnv }} o
 */
export function dropAgentUnderDaemon({ platform = process.platform, home = os.homedir(), env = process.env }) {
  if (platform !== 'darwin' || env.MOPILOT_HOST_SUPERVISED !== 'system') return false;
  const agent = path.join(home, 'Library', 'LaunchAgents', 'ai.mopilot.host.plist');
  const had = fs.existsSync(agent);
  fs.rmSync(agent, { force: true });
  return had;
}

/**
 * Write the unit; the caller says how to start it. Under a system daemon the user's agent is removed instead of written, and starting
 * restarts the daemon's Host onto the files just installed.
 * @param {Parameters<typeof renderUnit>[0] & { daemonPlist?: string }} o
 */
export function installUnit(o) {
  const daemonPlist = o.daemonPlist ?? DAEMON_PLIST;
  if (runsAsDaemon({ platform: o.platform, daemonPlist })) {
    const agent = renderUnit(o).file;
    fs.rmSync(agent, { force: true });
    return { file: daemonPlist, start: launchdStart(shellQuote(agent)), daemon: true };
  }
  if ((o.platform ?? process.platform) === 'win32' || o.wsl) return installTask(o);
  const { file, text } = renderUnit(o);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  const start =
    (o.platform ?? process.platform) === 'darwin'
      ? launchdStart(shellQuote(file))
      : 'systemctl --user daemon-reload && systemctl --user enable mopilot-host && systemctl --user restart mopilot-host';
  return { file, start, daemon: false };
}

/**
 * A Windows or WSL Host's task: its files written, then the commands that register it, stop a Host an earlier install started and start
 * this one (the caller runs them in order; a Windows task starts nothing by itself until the next logon).
 * @param {Parameters<typeof renderUnit>[0]} o
 * @returns {{ file: string, start: string, daemon: false, commands: { bin: string, args: string[] }[] }}
 */
function installTask(o) {
  if (!o.task) throw new Error('The scheduled task needs this Windows user, which could not be read.');
  const { file, text, extra = [] } = renderUnit(o);
  fs.mkdirSync(serviceDir(o), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, taskBytes(text));
  for (const e of extra) fs.writeFileSync(e.file, e.text, { mode: 0o700 });
  const name = taskName(o.task.distro);
  const start = `Started the scheduled task "${name}"`;
  if (o.wsl) {
    const taskFile = /** @type {NonNullable<TaskFacts['windowsPath']>} */ (o.task.windowsPath)(file);
    return {
      file,
      start,
      daemon: false,
      commands: [{ bin: '/bin/sh', args: ['-c', wslStartScript({ name, dataDir: o.dataDir, taskFile, systemdUnit: systemdUnitOf(o) })] }],
    };
  }
  return {
    file,
    start,
    daemon: false,
    commands: [
      { bin: 'schtasks.exe', args: ['/Create', '/F', '/TN', name, '/XML', file] },
      powershell(windowsStopScript({ name, lockPath: path.win32.join(o.dataDir, 'host.lock') })),
      { bin: 'schtasks.exe', args: ['/Run', '/TN', name] },
      powershell(startedCheckScript(name)),
    ],
  };
}

/** Where a Linux Host's systemd unit is: a WSL install retires one an install before WSL tasks left. @param {Parameters<typeof renderUnit>[0]} o */
const systemdUnitOf = (o) => renderUnit({ ...o, platform: 'linux', wsl: false, task: undefined }).file;

/** One PowerShell command line. @param {string} script */
const powershell = (script) => ({ bin: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-Command', script] });

/**
 * What the daemon's plist needs (shared/host/launchDaemon.mjs `renderDaemonPlist`): this user, and the Host started through the links
 * an install keeps current (`~/.mopilot-host/current`, its Node under `runtime/current`) when this Host runs from them, so a later
 * install or update needs no new plist.
 * @param {{ home?: string, env?: NodeJS.ProcessEnv, user?: string, nodePath: string, binPath: string, dataDir: string, realpath?: (p: string) => string }} o
 */
export function daemonInfo({
  home = os.homedir(),
  env = process.env,
  user = os.userInfo().username,
  nodePath,
  binPath,
  dataDir,
  realpath = fs.realpathSync,
}) {
  /** The stable link when it leads to `actual`, else `actual`. @param {string} link @param {string} actual */
  const stable = (link, actual) => {
    try {
      return realpath(link) === realpath(actual) ? link : actual;
    } catch {
      return actual;
    }
  };
  const root = path.join(home, '.mopilot-host');
  return {
    user,
    home,
    node: stable(path.join(root, 'runtime', 'current', 'bin', 'node'), nodePath),
    bin: stable(path.join(root, 'current', 'host', 'bin', 'mopilot-host.mjs'), binPath),
    dataDir,
    path: oneLine('PATH', env.PATH ?? ''),
  };
}

/**
 * The command that stops the service the unit runs, so a Host that was installed does not outlive its uninstall.
 * @param {Parameters<typeof renderUnit>[0]} o
 */
export function stopCommand(o) {
  if ((o.platform ?? process.platform) === 'win32')
    return powershell(windowsStopScript({ name: taskName(), lockPath: path.win32.join(o.dataDir, 'host.lock'), remove: true }));
  if (o.wsl) {
    // a task whose distribution cannot be read is not named: the plain name is the Windows Host's own task
    const name = o.task?.distro ? taskName(o.task.distro) : null;
    return { bin: '/bin/sh', args: ['-c', wslStopScript({ name, dataDir: o.dataDir, systemdUnit: systemdUnitOf(o), remove: true })] };
  }
  return (o.platform ?? process.platform) === 'darwin'
    ? { bin: '/bin/sh', args: ['-c', launchdStop()] }
    : { bin: 'systemctl', args: ['--user', 'disable', '--now', 'mopilot-host'] };
}

/** Remove the unit `installUnit` wrote; a unit that is not there is already removed. The caller stops the service first. @param {Parameters<typeof renderUnit>[0]} o */
export function uninstallUnit(o) {
  const { file } = renderUnit({ ...o, task: undefined });
  const existed = fs.existsSync(file);
  fs.rmSync(file, { force: true });
  // a task's own folder in the data dir holds only what install wrote there (its run script)
  if ((o.platform ?? process.platform) === 'win32' || o.wsl) fs.rmSync(serviceDir(o), { recursive: true, force: true });
  return { file, existed };
}
