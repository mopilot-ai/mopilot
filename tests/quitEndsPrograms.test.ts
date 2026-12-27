// Nothing MoPilot started outlives it: a program stopped while the app is leaving is signalled before the stop returns, because the app may be gone a moment later. opencode's own server, which has no input to see closed, ran on after a quick quit.
import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const ROOT = path.join(import.meta.dirname, '..');
const WINBIN = path.join(ROOT, 'electron/platform/winbin.cjs');
const { appLeaves, killTree, spawnGroup } = require('../electron/platform/winbin.cjs');
const { signalTreeNow, processTableNow } = require('../electron/platform/processTree.cjs');

const posix = process.platform !== 'win32';
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const started = new Set<number>();
afterEach(() => {
  appLeaves(false);
  for (const pid of started)
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // ended already
    }
  started.clear();
});

/** An app that starts a program with no input, stops it and exits at once, as a quit does; resolves with the program's pid once the app is gone. */
async function quickQuit(leaves: boolean): Promise<number> {
  const app = `
    const { spawnGroup, killTree, appLeaves } = require(${JSON.stringify(WINBIN)});
    const program = "process.stdout.write('up'); setInterval(() => {}, 1000)";
    const child = spawnGroup(require('node:child_process').spawn, process.execPath, ['-e', program], { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.once('data', () => {
      require('node:fs').writeSync(1, String(child.pid));
      if (${leaves}) appLeaves();
      killTree(child);
      process.exit(0);
    });`;
  const out = await new Promise<string>((resolve, reject) =>
    childProcess.execFile(process.execPath, ['-e', app], { cwd: ROOT }, (error, stdout) => (error ? reject(error) : resolve(stdout))),
  );
  const pid = Number(out);
  assert.ok(pid > 1, out);
  started.add(pid);
  return pid;
}

test('a program with no input is gone after a quit that leaves at once; without word of the quit it ran on', { skip: !posix }, async () => {
  const pid = await quickQuit(true);
  await waitFor(() => !alive(pid), 'the program to end');
  const before = await quickQuit(false);
  assert.equal(alive(before), true, 'the stop waited for the process table, and the app was gone first');
});

test('while the app leaves, a stop signals the group and what descends from it before it returns', { skip: !posix }, () => {
  const sent: any[] = [];
  const kill = mock.method(process, 'kill', (pid: number, sig: any) => {
    // whether the pid is still the child's is asked with signal 0
    if (sig !== 0) sent.push([pid, sig]);
    return true;
  });
  try {
    const child: any = { pid: 987_654, group: true, exitCode: null, signalCode: null, kill: mock.fn() };
    appLeaves();
    assert.equal(killTree(child), true);
    assert.deepEqual(sent, [[-987_654, 'SIGTERM']], 'signalled already');
    assert.equal(child.stopped, true);
    assert.equal(child.kill.mock.callCount(), 0);
  } finally {
    kill.mock.restore();
  }
});

test('a program that ended meanwhile is not signalled by its number, which may be another program by now; what it left behind is looked for', {
  skip: !posix,
}, () => {
  const sent: any[] = [];
  const kill = mock.method(process, 'kill', (pid: number, sig: any) => {
    if (sig !== 0) sent.push([pid, sig]);
    return true;
  });
  try {
    // nothing in the process table has the recorded number
    const watch = { root: 987_654, known: new Map([[987_655, 987_655]]), stopped: true, stop: () => undefined };
    const child: any = { pid: 987_654, group: true, exitCode: 0, signalCode: null, watch, kill: mock.fn(() => false) };
    appLeaves();
    assert.equal(killTree(child), false);
    assert.deepEqual(sent, []);
  } finally {
    kill.mock.restore();
  }
});

test('the signal reaches every group of the tree and what was recorded below it; nothing there is said, and an unreadable table still ends the group', () => {
  const rows = [
    [1, 0, 1],
    [10, 1, 10],
    [100, 10, 100],
    [101, 100, 100],
    [200, 101, 200],
    [300, 1, 300],
    [301, 1, 10],
  ];
  const sent: any[] = [];
  const kill = (pid: number, sig: string) => void sent.push([pid, sig]);
  // 300 lost its parent and leads a group of its own; 301 shares MoPilot's group, so it is signalled alone
  const known = new Map([
    [300, 300],
    [301, 10],
  ]);
  assert.equal(signalTreeNow(100, 'SIGTERM', { table: () => rows, kill, own: 10, known }), true);
  assert.deepEqual(sent, [
    [-100, 'SIGTERM'],
    [-200, 'SIGTERM'],
    [-300, 'SIGTERM'],
    [301, 'SIGTERM'],
  ]);
  const gone = () => {
    throw Object.assign(new Error('gone'), { code: 'ESRCH' });
  };
  assert.equal(signalTreeNow(100, 'SIGTERM', { table: () => rows, kill: gone, own: 10 }), false);
  const failed = processTableNow(() => {
    throw new Error('no core');
  });
  assert.deepEqual(failed, []);
  sent.length = 0;
  assert.equal(signalTreeNow(100, 'SIGTERM', { table: () => failed, kill, own: 10 }), true);
  assert.deepEqual(sent, [[-100, 'SIGTERM']]);
});

test('a stop still waiting for the process table is done there and then when the app leaves', { skip: !posix }, () => {
  const sent: any[] = [];
  const kill = mock.method(process, 'kill', (pid: number, sig: any) => {
    if (sig !== 0) sent.push([pid, sig]);
    return true;
  });
  try {
    const running: any = { pid: 987_654, group: true, exitCode: null, signalCode: null, kill: mock.fn() };
    // ended, and its number taken: only what was recorded below it is looked for
    const ended: any = { pid: 987_660, group: true, exitCode: 0, signalCode: null, kill: mock.fn() };
    ended.watch = { root: 987_660, known: new Map([[987_661, 987_661]]), stopped: true, stop: () => undefined };
    assert.equal(killTree(running), true);
    assert.equal(killTree(ended), true);
    assert.deepEqual(sent, [], 'the table is not read yet');
    appLeaves();
    assert.deepEqual(sent, [[-987_654, 'SIGTERM']]);
  } finally {
    kill.mock.restore();
  }
});

test('a program that ends with the app, started while it leaves, is stopped at once; a stop that fails does not keep the others', {
  skip: !posix,
}, async () => {
  const idle = ['-e', 'setInterval(() => {}, 1000)'];
  const options = { stdio: 'ignore' as const, endsWithApp: true };
  appLeaves(false);
  const failing = spawnGroup(childProcess.spawn, process.execPath, idle, options);
  const other = spawnGroup(childProcess.spawn, process.execPath, idle, options);
  started.add(failing.pid).add(other.pid);
  const real = failing.kill.bind(failing);
  failing.group = false;
  failing.kill = () => {
    throw new Error('cannot stop');
  };
  appLeaves();
  await waitFor(() => !alive(other.pid), 'the other program to end');
  const late = spawnGroup(childProcess.spawn, process.execPath, idle, options);
  started.add(late.pid);
  assert.equal(late.stopped, true);
  await waitFor(() => !alive(late.pid), 'the late program to end');
  real('SIGKILL');
});

test('I: every program started without an input is ended by the quit, in the place named here', () => {
  // it cannot see its input close when the app is gone, so somebody has to end it
  const ENDED: Record<string, string> = {
    'electron/harness/opencode/serve.cjs': "electron/app/ipc/providers.cjs stops the service's server at will-quit",
    'electron/platform/gitClone.cjs': 'a clone is stopped as the app leaves (endsWithApp), and git removes what it had',
    'electron/harness/quietRun.cjs': 'the quit waits for an update to stop (installerQuitHold); a usage read is stopped as the app leaves',
  };
  const files = childProcess
    .execFileSync('git', ['ls-files', 'electron'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter((f) => f.endsWith('.cjs'));
  const found = files.filter((f) => /spawnGroup\(\s*[\s\S]{0,400}?stdio: \['ignore'/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  assert.deepEqual(
    found.sort(),
    Object.keys(ENDED).sort(),
    'a program started without an input is named here, with what ends it at a quit',
  );
  assert.match(fs.readFileSync(path.join(ROOT, 'electron/app/ipc/providers.cjs'), 'utf8'), /'will-quit'[\s\S]{0,120}\.stop\(\)/);
});
