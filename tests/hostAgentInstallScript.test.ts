// A Host installs Antigravity (agy) with the vendor's own script from the install table (host/src/agentInstall.mjs): only that command, only for the agents allowed it, and the new CLI must start.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore: plain ESM without declarations
import { createInstaller, installRecipe, scriptReason, servedPath } from '../host/src/agentInstall.mjs';

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'host-agent-script-')));
after(() => fs.rmSync(base, { recursive: true, force: true }));
const until = async (fn: () => any, ms = 8000) => {
  const end = Date.now() + ms;
  while (!(await fn())) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

const SCRIPT = 'curl -fsSL https://antigravity.google/cli/install.sh | bash';

/** A Host whose `sh -c <script>` is replaced by `shBody` (a shell snippet run with HOME set): what the vendor script would do. */
function world(shBody: string, { curl = true, installMs, bash = true }: { curl?: boolean; installMs?: number; bash?: boolean } = {}) {
  const root = fs.mkdtempSync(path.join(base, 'w-'));
  const home = path.join(root, 'home');
  const bin = path.join(root, 'bin');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  if (curl) fs.writeFileSync(path.join(bin, 'curl'), '#!/bin/sh\n', { mode: 0o755 });
  const seen: string[][] = [];
  const installer = createInstaller({
    dataDir: path.join(root, 'data'),
    env: { PATH: curl && bash ? [bin, '/usr/bin', '/bin'].join(path.delimiter) : bin, HOME: home },
    platform: 'darwin',
    home,
    installMs,
    spawnFn: (cmd: string, args: string[], opts: any) => {
      if (/\/(ba)?sh$/.test(cmd)) seen.push(args);
      return /\/(ba)?sh$/.test(cmd) ? spawn(cmd, ['-c', shBody], opts) : spawn(cmd, args, opts);
    },
  });
  return { installer, home, seen };
}
const WRITES_AGY =
  'mkdir -p "$HOME/.local/bin"; printf "#!/bin/sh\\necho agy 1.5.20\\n" > "$HOME/.local/bin/agy"; chmod +x "$HOME/.local/bin/agy"; echo "Installed agy"';

test('the recipe for agy is the table’s script line; no other agent without npm gets one', () => {
  assert.deepEqual(installRecipe('antigravity', 'darwin'), {
    harness: 'antigravity',
    name: 'Antigravity',
    via: 'script',
    command: SCRIPT,
    bins: ['agy', 'agy.exe', 'agy_acp_server.par', 'agy_acp_server', 'agy_acp_server.exe'],
  });
  assert.equal(installRecipe('antigravity', 'linux')?.via, 'script');
  assert.equal(installRecipe('antigravity', 'win32'), null);
  assert.equal(installRecipe('cursor', 'darwin'), null, 'a script line alone does not make an agent installable here');
});

test('the Host installs agy with the vendor script, checks it starts, and ends done with its version', async () => {
  const w = world(WRITES_AGY);
  assert.deepEqual([...w.installer.installable([{ id: 'antigravity', detected: false }])], ['antigravity']);
  w.installer.start({ harness: 'antigravity' });
  await until(() => w.installer.status('antigravity')?.state === 'done');
  assert.equal(w.installer.status('antigravity')!.version, 'agy 1.5.20');
  assert.equal(w.seen.length, 1);
});

test('a failing script, a missing curl and a CLI that does not start are failures with their cause, and leave no binary behind', async () => {
  const fail = world('echo "curl: (6) could not resolve host" >&2; exit 6');
  fail.installer.start({ harness: 'antigravity' });
  await until(() => fail.installer.status('antigravity')?.state === 'failed');
  assert.match(fail.installer.status('antigravity')!.error!, /could not resolve host/);

  const nocurl = world(WRITES_AGY, { curl: false });
  nocurl.installer.start({ harness: 'antigravity' });
  await until(() => nocurl.installer.status('antigravity')?.state === 'failed');
  assert.match(nocurl.installer.status('antigravity')!.error!, /curl/);
  assert.equal(nocurl.seen.length, 0, 'nothing ran');

  const nobin = world('echo done');
  nobin.installer.start({ harness: 'antigravity' });
  await until(() => nobin.installer.status('antigravity')?.state === 'failed');
  assert.match(nobin.installer.status('antigravity')!.error!, /no agy command/);

  const broken = world(
    'mkdir -p "$HOME/.local/bin"; printf "#!/bin/sh\\necho nope >&2; exit 3\\n" > "$HOME/.local/bin/agy"; chmod +x "$HOME/.local/bin/agy"',
  );
  broken.installer.start({ harness: 'antigravity' });
  await until(() => broken.installer.status('antigravity')?.state === 'failed');
  assert.match(broken.installer.status('antigravity')!.error!, /does not start/);
  assert.equal(fs.existsSync(path.join(broken.home, '.local', 'bin', 'agy')), false, 'a CLI that does not start is taken off');
});

test('a script that runs too long is stopped; cancelling stops it', async () => {
  const slow = world('sleep 30', { installMs: 100 });
  slow.installer.start({ harness: 'antigravity' });
  await until(() => slow.installer.status('antigravity')?.state === 'failed');
  assert.equal(slow.installer.status('antigravity')!.error, 'The install ran too long and was stopped.');
  const cancel = world('sleep 30');
  cancel.installer.start({ harness: 'antigravity' });
  await until(() => cancel.installer.status('antigravity')?.state === 'running');
  cancel.installer.cancel('antigravity');
  await until(() => cancel.installer.idle());
  assert.equal(cancel.installer.status('antigravity')!.state, 'cancelled');
});

test('scriptReason reads the script’s own error lines, else its exit code', () => {
  assert.equal(scriptReason(['downloading', 'curl: could not resolve host'], 6), 'curl: could not resolve host');
  assert.equal(scriptReason(['x'], 2), 'The install ended with code 2.');
  assert.equal(scriptReason([], null), 'The install was stopped before it finished.');
});

test('a serving Host finds a CLI the script put in ~/.local/bin, after the person’s own folders', () => {
  const p = servedPath({ env: { PATH: '/usr/bin', HOME: '/home/me' }, dataDir: '/data', platform: 'linux', shellPath: () => '/own/bin' });
  const dirs = p.split(path.delimiter);
  assert.deepEqual(dirs.slice(0, 3), ['/own/bin', '/usr/bin', '/home/me/.local/bin']);
});

test('the script runs under bash with pipefail, so a download that fails midway fails the install', async () => {
  const w = world(WRITES_AGY);
  w.installer.start({ harness: 'antigravity' });
  await until(() => w.installer.status('antigravity')?.state === 'done');
  assert.deepEqual(w.seen[0]!.slice(0, 2), ['-o', 'pipefail']);
  assert.equal(w.seen[0]![2], '-c');
});

test('an agy the person already has off the PATH is theirs: the install is done at once, and a failed run never removes it', async () => {
  const own = world('exit 1');
  fs.mkdirSync(path.join(own.home, '.local', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(own.home, '.local', 'bin', 'agy'), '#!/bin/sh\necho agy 1\n', { mode: 0o755 });
  assert.equal(own.installer.start({ harness: 'antigravity' }).state, 'done');
  assert.equal(own.seen.length, 0);
  // a binary that appears while the install waits (so the start check passed) is not removed by its failure
  const race = world('exit 1');
  race.installer.start({ harness: 'antigravity' });
  fs.mkdirSync(path.join(race.home, '.local', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(race.home, '.local', 'bin', 'agy'), '#!/bin/sh\necho agy 1\n', { mode: 0o755 });
  await until(() => race.installer.status('antigravity')?.state === 'failed');
  assert.equal(fs.existsSync(path.join(race.home, '.local', 'bin', 'agy')), true);
});

test('without bash on the PATH the script runs under sh; npm that runs too long is stopped', async () => {
  // no bash anywhere on this Host's PATH: sh (its builtins and absolute tools only) runs the script
  const w = world(
    'cd "$HOME" && /bin/mkdir -p .local/bin && printf "#!/bin/sh\\necho agy 9\\n" > .local/bin/agy && /bin/chmod +x .local/bin/agy',
    { bash: false },
  );
  w.installer.start({ harness: 'antigravity' });
  await until(() => w.installer.status('antigravity')?.state === 'done');
  assert.deepEqual(w.seen[0]!.slice(0, 1), ['-c'], 'no -o pipefail without bash');
  // npm that does not finish in time
  const root = fs.mkdtempSync(path.join(base, 'npm-'));
  const nodeDir = path.join(root, 'node', 'bin');
  fs.mkdirSync(nodeDir, { recursive: true });
  fs.symlinkSync(process.execPath, path.join(nodeDir, 'node'));
  fs.writeFileSync(path.join(nodeDir, 'npm'), '#!/bin/sh\nsleep 30\n', { mode: 0o755 });
  const slow = createInstaller({
    dataDir: path.join(root, 'data'),
    env: { PATH: '/usr/bin:/bin', HOME: root },
    platform: 'darwin',
    execPath: path.join(nodeDir, 'node'),
    installMs: 100,
  });
  slow.start({ harness: 'codex' });
  await until(() => slow.status('codex')?.state === 'failed');
  assert.equal(slow.status('codex')!.error, 'The install ran too long and was stopped.');
});
