// Closes a launched app within a bound, and when it does not exit says what was still running (a close that hangs must not spend the whole test timeout unexplained, #6362).
import { execFileSync } from 'node:child_process';
import type { ElectronApplication } from '@playwright/test';
import { describeApp, watchedApp } from './appWatch';

/** How long a closing app may take: its own quit deadline is 10 s (electron/app/lifecycle.cjs), and a quit that asks to save work takes a few seconds more. */
export const CLOSE_MS = 45_000;

const readOut = (cmd: string, args: string[]): string => {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', timeout: 10_000 });
  } catch (error) {
    return `(${cmd} failed: ${(error as Error).message.split('\n')[0]})`;
  }
};

/** What the machine shows about the app's process tree (Linux and macOS), for the failure message. */
function describeProcesses(pid: number | undefined): string {
  if (process.platform === 'win32') return 'process listing is not taken on Windows';
  const tree = readOut('ps', ['-eo', 'pid,ppid,pgid,stat,etimes,wchan:20,args', '--forest']).split('\n');
  const head = tree[0] ?? '';
  const mine = tree.filter((line) => /electron|host-chats|fake-|ssh|node /i.test(line)).slice(0, 60);
  const status = pid
    ? readOut('cat', [`/proc/${pid}/status`])
        .split('\n')
        .slice(0, 12)
        .join('\n')
    : '';
  return [head, ...mine, status].join('\n');
}

/** Closes the app; a close that outlasts CLOSE_MS throws with the process listing and ends the app's process. */
export async function closeApp(app: ElectronApplication, label: string, closeMs = CLOSE_MS): Promise<void> {
  let pid: number | undefined;
  try {
    pid = app.process().pid;
  } catch {
    pid = undefined;
  }
  const asked = Date.now();
  let timer: NodeJS.Timeout | undefined;
  const exited = await Promise.race([
    app.close().then(
      () => true,
      () => true,
    ),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), closeMs);
    }),
  ]);
  clearTimeout(timer);
  if (exited) return;
  const listing = describeProcesses(pid);
  if (pid) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
  throw new Error(
    `${label}: the app did not exit ${closeMs / 1000} s after it was asked to close.\n${listing}\n${describeApp(watchedApp(app), asked)}`,
  );
}
