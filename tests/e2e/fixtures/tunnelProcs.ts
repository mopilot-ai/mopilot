// The ssh tunnels of one launch still running on this machine, found by the launch's own folder in their arguments (Linux and macOS).
import { execFileSync } from 'node:child_process';

export type Proc = { pid: number; args: string };

/** Every process whose arguments name `dir` and run `ssh -N` (the app's tunnels and port forwards). */
export function tunnelProcesses(dir: string): Proc[] {
  const out = execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8', timeout: 10_000 });
  return out
    .split('\n')
    .map((line) => /^\s*(\d+)\s+(.*)$/.exec(line))
    .flatMap((m) => (m && m[2].includes(dir) && / -N /.test(m[2]) && !m[2].startsWith('ps ') ? [{ pid: Number(m[1]), args: m[2] }] : []));
}

/** Ends what `tunnelProcesses` found, by pid, so a failing run leaves nothing behind. */
export function endProcesses(procs: Proc[]): void {
  for (const p of procs) {
    try {
      process.kill(p.pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
}

/** Waits until `ask` is true (polling), or `ms` passes; returns whether it became true. */
export async function until(ask: () => boolean, ms: number, step = 200): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (ask()) return true;
    await new Promise((r) => setTimeout(r, step));
  }
  return ask();
}
