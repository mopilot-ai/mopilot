// What the ops commands need on Windows and in WSL: one PATH in the environment, the Windows user and distribution a task is registered for, the far end an SSH tunnel reaches, and running the task's commands in order.
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import { WSL_FACTS_SCRIPT, wslFactsOf } from './windowsService.mjs';

/**
 * The environment with its search path under one name, `PATH`. Windows spells it `Path` and finds it in any case, but a copy of the
 * environment is an ordinary object: `{ ...env, PATH }` would hold both, and which one a child gets is not defined.
 * @param {NodeJS.ProcessEnv} env
 * @returns {NodeJS.ProcessEnv}
 */
export function onePath(env) {
  /** @type {NodeJS.ProcessEnv} */
  const out = {};
  /** @type {string | undefined} */
  let found;
  for (const [k, v] of Object.entries(env)) {
    if (k.toUpperCase() === 'PATH') found ??= v;
    else out[k] = v;
  }
  return found === undefined ? out : { ...out, PATH: found };
}

/**
 * One command, waited for: its exit status and what it printed.
 * @param {{ bin: string, args: string[] }} c
 * @returns {{ status: number | null, stdout: string, stderr: string }}
 */
export function runCommand({ bin, args }) {
  const r = spawnSync(bin, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr || r.error?.message || '' };
}

/**
 * Whether this machine's Host runs under a Windows task (Windows itself, or a WSL distribution that can start Windows programs), and what
 * the task needs: this Windows user, and in WSL the distribution. `task` is null when the machine would not say.
 * @param {{ platform: NodeJS.Platform, env: NodeJS.ProcessEnv, wsl: boolean, run?: typeof runCommand, user?: () => string }} o `wsl`: this
 * Linux is a WSL distribution with interop on (windowsService.mjs `wslInterop`); `user`: who runs this, whom a WSL task runs the Host as
 * @returns {{ wsl: boolean, task: import('./install.mjs').TaskFacts | null } | null} null: neither
 */
export function taskFacts({ platform, env, wsl, run = runCommand, user = () => os.userInfo().username }) {
  if (platform === 'win32') {
    const user = env.USERNAME ?? '';
    return { wsl: false, task: user ? { userId: env.USERDOMAIN ? `${env.USERDOMAIN}\\${user}` : user } : null };
  }
  if (platform !== 'linux' || !wsl) return null;
  const said = run({ bin: '/bin/sh', args: ['-c', WSL_FACTS_SCRIPT] });
  const facts = said.status === 0 ? wslFactsOf(said.stdout) : null;
  return { wsl: true, task: facts && { ...facts, user: user() } };
}

/**
 * Runs a task's commands in order and stops at the first that fails, saying which; true when all ran.
 * @param {{ bin: string, args: string[] }[]} commands @param {typeof runCommand} run @param {(line: string) => void} err
 */
export function runAll(commands, run, err) {
  for (const c of commands) {
    const r = run(c);
    if (r.status !== 0) {
      err(`${c.bin} failed (${r.status ?? 'no exit code'}): ${(r.stderr || r.stdout).trim().split('\n')[0] || 'it printed nothing'}`);
      return false;
    }
  }
  return true;
}

/**
 * Where an SSH tunnel reaches this Host: its socket, or on Windows its loopback port (`host:port`), since Win32-OpenSSH forwards no pipe.
 * @param {{ socketPath: string, forward?: { host: string, port: number } }} paths
 */
export const tunnelEnd = (paths) => (paths.forward ? `${paths.forward.host}:${paths.forward.port}` : paths.socketPath);
