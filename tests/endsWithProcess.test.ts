// Programs that must not outlive the process (electron/platform/endsWithProcess.cjs): ended at its exit event, and at once when they start after it, which Electron's last turns of the main loop allow (#6463).
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import path from 'node:path';
import { createRequire } from 'node:module';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const ROOT = path.join(import.meta.dirname, '..');
const MODULE = path.join(ROOT, 'electron/platform/endsWithProcess.cjs');
const { endsWithProcess, processEnds } = require('../electron/platform/endsWithProcess.cjs');

afterEach(() => processEnds(false));

test('each program is ended once as the process ends; one that ended by itself is left alone, and one that fails to end keeps no other', () => {
  const ended: string[] = [];
  const end = (name: string) => () => void ended.push(name);
  endsWithProcess(end('ssh'));
  const forget = endsWithProcess(end('gone by itself'));
  endsWithProcess(() => {
    throw new Error('no such process');
  });
  endsWithProcess(end('dev server'));
  forget();
  assert.deepEqual(ended, []);
  processEnds();
  assert.deepEqual(ended, ['ssh', 'dev server']);
  processEnds();
  assert.deepEqual(ended, ['ssh', 'dev server'], 'once');
});

test('one started after the exit event is ended at once', () => {
  processEnds();
  const ended: string[] = [];
  const forget = endsWithProcess(() => ended.push('late ssh'));
  assert.deepEqual(ended, ['late ssh']);
  forget();
});

for (const [what, before] of [
  ['what runs at its exit, and what its code starts after that event', 'start()'],
  ['the first program it ever starts, when that is after the event', 'null'],
])
  test(`a real process leaves nothing behind: ${what}`, { skip: process.platform === 'win32' }, async (t) => {
    const app = `
      const { endsWithProcess } = require(${JSON.stringify(MODULE)});
      const { spawn } = require('node:child_process');
      const start = () => {
        const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
        endsWithProcess(() => child.kill('SIGKILL'));
        return child.pid;
      };
      const running = ${before};
      // this listener comes after the module's own, as the code Electron still runs after the event does
      process.on('exit', () => require('node:fs').writeSync(1, [running, start()].filter(Boolean).join(' ')));
      process.exit(0);`;
    const out = await new Promise<string>((resolve, reject) =>
      childProcess.execFile(process.execPath, ['-e', app], { cwd: ROOT }, (error, stdout) => (error ? reject(error) : resolve(stdout))),
    );
    const pids = out.split(' ').map(Number);
    assert.equal(pids.length, before === 'null' ? 1 : 2, out);
    assert.ok(
      pids.every((pid) => pid > 1),
      out,
    );
    const alive = (pid: number) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    t.after(() => {
      for (const pid of pids) if (alive(pid)) process.kill(pid, 'SIGKILL');
    });
    await waitFor(() => !pids.some(alive), 'every program to end');
  });
