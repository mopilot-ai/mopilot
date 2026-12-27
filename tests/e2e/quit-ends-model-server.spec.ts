// Quitting while MoPilot's own opencode server starts, and right after it listens, also with the core's threads busy (as
// while the app is still opening): no process of the app's is left.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/app';

/** Every process still running that this launch started: on Linux by what it inherited (the launch's folder), elsewhere by its pid. */
function running(dir: string, pids: number[]): string[] {
  const alive = pids.filter((pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  });
  if (process.platform !== 'linux') return alive.map(String);
  const found: string[] = [];
  for (const pid of fs.readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
    try {
      if (Number(pid) === process.pid || !fs.readFileSync(`/proc/${pid}/environ`, 'utf8').includes(dir)) continue;
      const command = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').trim();
      // a process that ended and waits to be collected has no command line
      if (command) found.push(`${pid} ${command.slice(0, 200)}`);
    } catch {
      // ended meanwhile, or not ours to read
    }
  }
  return found;
}

test.skip(process.platform === 'win32', 'process groups are POSIX; Windows holds them in a Job Object');
test.use({ acp: { opencode: { serve: { delayMs: 15_000 } } } });

for (const busy of [false, true])
  test.describe(busy ? 'with the core busy' : 'with the app idle', () => {
    if (busy) test.use({ mainRequire: [path.join(__dirname, 'fixtures/busy-core.cjs')] });

    for (const moment of ['while it starts', 'right after it listens'] as const)
      test(`quitting ${moment} leaves no process of the app's`, async ({ harness }) => {
        test.setTimeout(120_000);
        // what Settings and the pickers ask: it starts the server when none runs
        await harness.page.evaluate(() => void window.native.providers.catalog('opencode').catch(() => {}));
        const said = (kind: string) => harness.acpLog('opencode').find((line) => line.kind === kind);
        await expect.poll(() => said('serve')).toBeTruthy();
        const { pid, child } = said('serve');
        if (moment === 'right after it listens') await expect.poll(() => said('listening'), { timeout: 30_000 }).toBeTruthy();
        else expect(said('listening')).toBeUndefined();
        try {
          // by the process's own end, not Playwright's close: a program left behind holds the app's pipes open
          const exited = new Promise<void>((resolve) => harness.app.process().once('exit', () => resolve()));
          await harness.app.evaluate(({ app }) => app.quit()).catch(() => {});
          await exited;
          await expect.poll(() => running(harness.dir, [pid, child]), { timeout: 10_000 }).toEqual([]);
        } finally {
          for (const left of [pid, child])
            try {
              process.kill(left, 'SIGKILL');
            } catch {
              // ended with the app
            }
        }
      });
  });
