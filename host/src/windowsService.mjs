// The Host's service on Windows and in a WSL distribution: a Scheduled Task, started at this user's logon, whose PowerShell loop restarts the Host as systemd's Restart=always does. A WSL Host runs under a task on the Windows side too, since WSL stops a distribution nothing on Windows holds open; that task is what keeps it up.
import fs from 'node:fs';
import path from 'node:path';
import { WSL_INTEROP_FILES } from '../../shared/host/wsl.mjs';

/** How long the loop waits before starting a Host that ended (systemd's RestartSec). */
const RESTART_SECONDS = 3;

/** @param {string} s */
const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * One PowerShell single-quoted word. PowerShell also ends such a word at a typographic single quote (U+2018 to U+201B), so each of those is
 * doubled as `'` is. The script goes on a command line inside double quotes, so a value with a double quote (or PowerShell's typographic
 * ones) or a control character cannot be carried and is refused.
 * @param {string} name @param {string} value
 */
function psWord(name, value) {
  if (/["\u201c-\u201e\u0000-\u001f\u007f]/.test(value))
    throw new Error(`${name} has a double quote or a control character, which cannot go into the scheduled task.`);
  return `'${value.replace(/['\u2018-\u201b]/g, '$&$&')}'`;
}

/** One POSIX shell word. @param {string} name @param {string} value */
function shWord(name, value) {
  if (/[\u0000-\u001f\u007f]/.test(value)) throw new Error(`${name} has a control character, which cannot go into the service script.`);
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/** Whether this Linux is a WSL distribution that can start Windows programs (its interop is on). @param {{ exists?: (p: string) => boolean }} [o] */
export const wslInterop = ({ exists = fs.existsSync } = {}) => WSL_INTEROP_FILES.some((f) => exists(f));

/** The task's name: one per Windows Host, one per WSL distribution, so a Windows Host and the Hosts of its distributions never replace each other. @param {string} [distro] */
export const taskName = (distro) => (distro ? `MoPilot Host (WSL ${distro})` : 'MoPilot Host');

/**
 * The task: at this user's logon, as this user without elevation, never stopped for running long or on battery, one instance at a time,
 * running PowerShell hidden with `script`.
 * @param {{ userId: string, script: string }} o
 */
export function renderTask({ userId, script }) {
  const user = xml(userId);
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>MoPilot Host</Description></RegistrationInfo>
  <Triggers><LogonTrigger><Enabled>true</Enabled><UserId>${user}</UserId></LogonTrigger></Triggers>
  <Principals><Principal id="Author"><UserId>${user}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>
    <Hidden>true</Hidden>
  </Settings>
  <Actions Context="Author"><Exec><Command>powershell.exe</Command><Arguments>-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -Command "${xml(script)}"</Arguments></Exec></Actions>
</Task>
`;
}

/** What a task file is written as: Task Scheduler reads the XML its declaration names, UTF-16 with a byte order mark. @param {string} text */
export const taskBytes = (text) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);

/**
 * While the task is registered: uninstall deletes it, so a loop that outlived the task's end stops; nothing else stops it (a file that cannot
 * be read for a moment, as at logon, would). @param {string} name
 */
const whileRegistered = (name) =>
  `while ($null -ne (Get-ScheduledTask -TaskName ${psWord('The task name', name)} -ErrorAction SilentlyContinue))`;

/**
 * The loop a Windows Host's task runs: the Host with the installing shell's PATH (and its MOPILOT_HOST_PORT, when it named one), its output
 * appended to `host.log` (as launchd's unit does), started again after it ends while the task is registered.
 * @param {{ name: string, nodePath: string, binPath: string, dataDir: string, env: NodeJS.ProcessEnv }} o
 */
export function windowsLoop({ name, nodePath, binPath, dataDir, env }) {
  const log = path.win32.join(dataDir, 'host.log');
  // a quoted PATH entry is legal and means the same unquoted; the quotes cannot go on the task's command line
  const pathList = (env.PATH ?? '').replace(/"/g, '');
  const run = [nodePath, binPath, 'serve', '--data-dir', dataDir]
    .map((a, i) => psWord(i ? 'An argument' : 'The path of node', a))
    .join(' ');
  return [
    `$env:MOPILOT_HOST_SUPERVISED='1'`,
    ...(pathList ? [`$env:PATH=${psWord('PATH', pathList)}`] : []),
    ...(env.MOPILOT_HOST_PORT ? [`$env:MOPILOT_HOST_PORT=${psWord('MOPILOT_HOST_PORT', env.MOPILOT_HOST_PORT)}`] : []),
    `${whileRegistered(name)} { & ${run} 2>&1 | ForEach-Object ToString | Out-File -FilePath ${psWord('The log file', log)} -Append -Encoding utf8; Start-Sleep -Seconds ${RESTART_SECONDS} }`,
  ].join('; ');
}

/**
 * The PowerShell that says whether the task started: Windows registers a task for a user who is not signed in but runs it only at their
 * next sign-in (it runs with their interactive session), so a start that did not happen is said, never reported as a start.
 * @param {string} name
 */
export function startedCheckScript(name) {
  return `Start-Sleep -Seconds 2; if ((Get-ScheduledTask -TaskName ${psWord('The task name', name)}).State -ne 'Running') { [Console]::Error.WriteLine('The task is registered but Windows did not start it: it runs while this user is signed in to Windows, and starts at their next sign-in.'); exit 1 }`;
}

/** The PowerShell that stops a Windows Host's task and its Host (the node whose pid is in the lock: a Host whose loop is gone is not restarted). @param {{ name: string, lockPath: string, remove?: boolean }} o */
export function windowsStopScript({ name, lockPath, remove = false }) {
  return [
    `schtasks.exe /End /TN ${psWord('The task name', name)} 2>&1 | Out-Null`,
    `$p = Get-Content -LiteralPath ${psWord('The lock', lockPath)} -ErrorAction SilentlyContinue`,
    `if ($p) { Get-Process -Id $p -ErrorAction SilentlyContinue | Where-Object ProcessName -eq 'node' | Stop-Process -Force }`,
    ...(remove ? [`schtasks.exe /Delete /F /TN ${psWord('The task name', name)} 2>&1 | Out-Null`] : []),
  ].join('; ');
}

/**
 * The loop a WSL Host's task runs on the Windows side: the distribution's own run script as the user who installed it (the distribution's
 * default user may be another, who cannot read this one's data), again whenever WSL ends it (`wsl --shutdown`), while the task is registered.
 * @param {{ name: string, distro: string, user: string, runScript: string }} o
 */
export function wslLoop({ name, distro, user, runScript }) {
  return `${whileRegistered(name)} { & wsl.exe -d ${psWord('The distribution', distro)} -u ${psWord('The user', user)} --exec /bin/sh ${psWord('The run script', runScript)}; Start-Sleep -Seconds ${RESTART_SECONDS} }`;
}

/**
 * The shell that says whether `$old` is a run of `runScript`: a pid kept in a file outlives a WSL restart, after which the same number can be
 * any process (the shell running install, say), which is never signalled.
 * @param {string} runScript
 */
const isRun = (runScript) =>
  `[ -n "$old" ] && [ "$old" != "$$" ] && tr '\\000' ' ' < "/proc/$old/cmdline" 2>/dev/null | grep -qF -- ${shWord('The run script', runScript)}`;

/**
 * The script a WSL Host runs inside its distribution. Ending a task ends its Windows processes only, never the Linux ones `wsl.exe` started,
 * so the newest run takes over: it stops the run before it (whose trap stops its Host), and a run that is no longer the newest leaves.
 * @param {{ nodePath: string, binPath: string, dataDir: string, env: NodeJS.ProcessEnv, unitFile: string }} o `unitFile`: the task file in the distribution, which uninstall removes
 */
export function wslRunScript({ nodePath, binPath, dataDir, env, unitFile }) {
  const pidFile = path.posix.join(dataDir, 'service', 'run.pid');
  const runScript = path.posix.join(dataDir, 'service', 'run.sh');
  const run = [nodePath, binPath, 'serve', '--data-dir', dataDir].map((a) => shWord('An argument', a)).join(' ');
  return `#!/bin/sh
# MoPilot Host's run in this WSL distribution, started by the Windows task (host/src/windowsService.mjs)
pidfile=${shWord('The pid file', pidFile)}
old=$(cat "$pidfile" 2>/dev/null)
${isRun(runScript)} && kill "$old" 2>/dev/null
echo "$$" > "$pidfile"
child=
trap '[ -n "$child" ] && kill "$child" 2>/dev/null; exit 0' TERM INT HUP
export MOPILOT_HOST_SUPERVISED=1
${env.PATH ? `export PATH=${shWord('PATH', env.PATH)}\n` : ''}while [ -e ${shWord('The task file', unitFile)} ] && [ "$(cat "$pidfile" 2>/dev/null)" = "$$" ]; do
  ${run} >> ${shWord('The log file', path.posix.join(dataDir, 'host.log'))} 2>&1 &
  child=$!
  wait "$child"
  child=
  sleep ${RESTART_SECONDS}
done
`;
}

/**
 * Where a WSL shell finds a Windows program: under the system folder as WSL mounts it (an ssh session into the distribution gets no Windows
 * PATH), else by name. Sets `$exe`. @param {string} rel its path under System32 @param {string} [name] its name on PATH
 */
const windowsExe = (rel, name = rel) => `exe=$(wslpath -u 'C:\\Windows\\System32\\${rel}' 2>/dev/null); [ -x "$exe" ] || exe=${name}`;

/** The shell that prints what a WSL Host's task needs: the distribution's root as Windows sees it, then this Windows user (`DOMAIN\user`). */
export const WSL_FACTS_SCRIPT = `wslpath -w / && ${windowsExe('whoami.exe')} && "$exe"`;

/**
 * The distribution, this Windows user, and a distribution path as Windows reaches it, read from what WSL_FACTS_SCRIPT printed; null when it
 * printed something else (no interop, an older WSL).
 * @param {string} said
 */
export function wslFactsOf(said) {
  const [root = '', user = ''] = said
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim());
  const m = /^(\\\\(?:wsl\.localhost|wsl\$)\\([^\\]+))\\?$/i.exec(root);
  if (!m || !/^[^\\]+\\[^\\]+$/.test(user)) return null;
  const unc = m[1];
  return { distro: m[2], userId: user, windowsPath: (/** @type {string} */ p) => unc + p.replace(/\//g, '\\') };
}

/**
 * The shell that stops a WSL Host: its task (when its name is known: a name it cannot say is never guessed, since the plain one is the
 * Windows Host's), its run in the distribution (whose trap stops its Host), and a systemd unit an install before WSL tasks left (two
 * services would fight over the data dir).
 * @param {{ name: string | null, dataDir: string, systemdUnit: string, remove?: boolean }} o
 */
export function wslStopScript({ name, dataDir, systemdUnit, remove = false }) {
  const pidFile = shWord('The pid file', path.posix.join(dataDir, 'service', 'run.pid'));
  return [
    ...(name
      ? [
          windowsExe('schtasks.exe'),
          `"$exe" /End /TN ${shWord('The task name', name)} >/dev/null 2>&1`,
          ...(remove ? [`"$exe" /Delete /F /TN ${shWord('The task name', name)} >/dev/null 2>&1`] : []),
        ]
      : []),
    `old=$(cat ${pidFile} 2>/dev/null || true); ${isRun(path.posix.join(dataDir, 'service', 'run.sh'))} && kill "$old" 2>/dev/null`,
    `rm -f ${pidFile}`,
    `if [ -e ${shWord('The systemd unit', systemdUnit)} ]; then systemctl --user disable --now mopilot-host >/dev/null 2>&1; rm -f ${shWord('The systemd unit', systemdUnit)}; fi`,
    'true',
  ].join('; ');
}

/**
 * The shell that registers a WSL Host's task from its file (a Windows path), then stops an earlier install's Host and starts the task, and
 * says when Windows did not start it. The task is registered before anything is stopped: a task Windows refuses leaves the service that
 * starts the Host now (a systemd unit, an earlier task) as it was, never a machine nothing starts the Host on after WSL restarts.
 * @param {{ name: string, dataDir: string, taskFile: string, systemdUnit: string }} o
 */
export function wslStartScript({ name, dataDir, taskFile, systemdUnit }) {
  // each step must work before the next runs
  return [
    'set -e',
    windowsExe('schtasks.exe'),
    `"$exe" /Create /F /TN ${shWord('The task name', name)} /XML ${shWord('The task file', taskFile)} >/dev/null`,
    wslStopScript({ name, dataDir, systemdUnit }),
    windowsExe('schtasks.exe'),
    `"$exe" /Run /TN ${shWord('The task name', name)} >/dev/null`,
    windowsExe('WindowsPowerShell\\v1.0\\powershell.exe', 'powershell.exe'),
    `"$exe" -NoProfile -NonInteractive -Command ${shWord('The check', startedCheckScript(name))}`,
  ].join('; ');
}
