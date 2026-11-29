// `mopilot-host install`: the service unit written for this machine (install.mjs) with the login shell's PATH, or what a Mac's daemon needs (`--print-daemon`); a Windows or WSL Host's task is also registered and started here (windowsService.mjs), since a Windows task starts nothing until the next logon.
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { daemonInfo, installUnit } from './install.mjs';
import { loginShellPath, withDir } from './loginPath.mjs';
import { runAll, taskFacts } from './windowsCli.mjs';

/**
 * @param {{ argv: string[], dataDir: string, env: NodeJS.ProcessEnv, home?: string, platform?: NodeJS.Platform, wsl: boolean, daemonPlist: string, runService: typeof import('./windowsCli.mjs').runCommand, out: (line: string) => void, err: (line: string) => void }} o
 * @returns {number} the exit code
 */
export function installCommand({ argv, dataDir, env, home, platform, wsl, daemonPlist, runService, out, err }) {
  // the service gets the login shell's PATH (agents in Homebrew, nvm, ~/.local/bin) and the Node the Host runs on, which nothing else may have on PATH
  const unitEnv = { ...env, PATH: withDir(loginShellPath({ env, platform }), path.dirname(process.execPath)) };
  const binPath = fileURLToPath(new URL('../bin/mopilot-host.mjs', import.meta.url));
  // what a Mac's daemon needs to start this Host at boot (shared/host/launchDaemon.mjs); the app renders the plist from it
  if (argv.includes('--print-daemon')) {
    out(JSON.stringify(daemonInfo({ home, env: unitEnv, nodePath: process.execPath, binPath, dataDir })));
    return 0;
  }
  const windows = taskFacts({ platform: platform ?? process.platform, env, wsl, run: runService });
  if (windows && !windows.task) {
    err(
      'Could not read the Windows user (and in WSL, the distribution) the scheduled task runs as. In WSL, turn interop on ([interop] enabled=true in /etc/wsl.conf).',
    );
    return 1;
  }
  const installed = installUnit({
    daemonPlist,
    home,
    env: unitEnv,
    platform,
    nodePath: process.execPath,
    binPath,
    dataDir,
    ...(windows && { wsl: windows.wsl, task: /** @type {import('./install.mjs').TaskFacts} */ (windows.task) }),
  });
  const { file, start, daemon } = installed;
  if ('commands' in installed) {
    if (!runAll(installed.commands, runService, err)) return 1;
    out(`Wrote ${file}\n${start}`);
    return 0;
  }
  out(daemon ? `Starts at boot from ${file}\nRestart it with: ${start}` : `Wrote ${file}\nStart it with: ${start}`);
  return 0;
}
