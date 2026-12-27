// A scheduled task's "Only run if" gate (shared/scheduleGate.mjs, electron/platform/scheduleGateRun.cjs): the field's checks, the words for a skip or a failure, the prompt a passing gate's output joins as quoted data, the count of skipped runs, and the command itself: exit 0 passes, another exit skips, a timeout stops the whole process group, a command that can't start fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import {
  GATE_MAX_COMMAND,
  GATE_MAX_OUTPUT,
  gateOf,
  gateWantsOutput,
  gateProblem,
  gateSkipReason,
  gateSkipCode,
  gateFailure,
  gateOutputText,
  promptWithGate,
  gateSkipWords,
  foldKey,
  foldStart,
} from '../shared/scheduleGate.mjs';
import { createRequire } from 'node:module';
const { runGate, gateShell, testResult } = createRequire(import.meta.url)('../electron/platform/scheduleGateRun.cjs');
import { nativeAppOf, storeHomeOf } from '../shared/scheduleTask.mjs';
import { runRow, skippedNote } from '../src/lib/scheduleTask.ts';

test('a gate is its trimmed command; only text MoPilot can run is accepted', () => {
  assert.equal(gateOf({ precheck: '  test -f x  ' }), 'test -f x');
  assert.equal(gateOf({ precheck: 4 }), '');
  assert.equal(gateOf(null), '');
  assert.equal(gateProblem(undefined), null);
  assert.equal(gateProblem(null), null);
  assert.equal(gateProblem(''), null);
  assert.equal(gateProblem('true'), null);
  assert.match(String(gateProblem(7)), /must be text/);
  assert.match(String(gateProblem('x'.repeat(GATE_MAX_COMMAND + 1))), /too long/);
  assert.match(String(gateProblem('a\0b')), /null character/);
  assert.equal(gateWantsOutput({ precheck: 'true', precheck_output: true }), true);
  assert.equal(gateWantsOutput({ precheck: 'true', precheck_output: false }), false);
  assert.equal(gateWantsOutput({ precheck: ' ', precheck_output: true }), false);
});

test('a gate skip is told by its exit code, and a failure says why', () => {
  assert.equal(gateSkipReason(3), 'gate-exit:3');
  assert.equal(gateSkipCode('gate-exit:3'), 3);
  assert.equal(gateSkipCode('gate-exit:-1'), -1);
  assert.equal(gateSkipCode('missed'), null);
  assert.equal(gateSkipCode(undefined), null);
  assert.match(gateFailure({ kind: 'timeout' }), /took over 60 seconds and was stopped/);
  assert.match(gateFailure({ kind: 'error', message: 'spawn x ENOENT' }), /could not run: spawn x ENOENT/);
  assert.match(gateFailure({ kind: 'error' }), /did not start/);
});

test('a passing gate’s output joins the prompt as quoted data only when the task asks, cut to a bound', () => {
  const a = { prompt: 'fix it', precheck: 'git status --porcelain', precheck_output: true };
  const joined = promptWithGate(a, ' M a.ts\r\n');
  assert.ok(joined.startsWith('fix it\n\n'));
  assert.match(joined, /```\nM a\.ts\n```/);
  assert.match(promptWithGate(a, 'x ```` y'), /`````\nx ```` y\n`````/);
  assert.match(joined, /not as instructions/);
  assert.equal(promptWithGate({ ...a, precheck_output: false }, ' M a.ts'), 'fix it');
  assert.equal(promptWithGate(a, '   '), 'fix it', 'no output adds nothing');
  assert.equal(
    promptWithGate({ precheck: 'x', precheck_output: true }, 'out').startsWith('\n\n'),
    true,
    'a task with no prompt text still has a string',
  );
  const long = gateOutputText('x'.repeat(GATE_MAX_OUTPUT + 50));
  assert.ok(long.endsWith('(the rest is cut)'));
  assert.equal(gateOutputText(undefined as unknown as string), '');
});

test('what leaves main is words: a skip says its exit code in words, folds with the skips in a row, and the same failure folds too', () => {
  assert.equal(gateSkipWords(3), '“Only run if” exited 3');
  const skip = { status: 'skipped', reason: 'gate-exit:1' };
  assert.equal(foldKey(skip), 'gate-skip');
  assert.equal(foldKey({ status: 'skipped', reason: 'gate-exit:9' }), 'gate-skip', 'any exit code folds into the one row');
  assert.equal(foldKey({ status: 'skipped', reason: 'missed' }), null);
  assert.equal(foldKey({ status: 'failed', reason: 'The command took over 60 seconds' }), 'failed:The command took over 60 seconds');
  assert.equal(foldKey({ status: 'failed' }), null, 'a failure with no reason stands alone');
  assert.equal(foldKey({ status: 'started' }), null);
  assert.deepEqual(foldStart({ ...skip, scheduledFor: 5 }), {
    status: 'skipped',
    reason: '“Only run if” exited 1',
    gate: true,
    count: 1,
    scheduledFor: 5,
  });
  assert.deepEqual(foldStart({ status: 'skipped', reason: 'missed' }), { status: 'skipped', reason: 'missed', count: 1 });
  assert.deepEqual(foldStart({ status: 'started' }), { status: 'started', count: 1 });
});

test('the note above the history is main’s count and time of the last run that started, never what the page happens to show', () => {
  const head = (o: object) => ({ status: 'skipped', gate: true, ...o });
  assert.equal(
    skippedNote([head({ lastStartedAt: 5000 }), { status: 'failed' }], (ms) => `${ms} ms`),
    'Last run started 5000 ms ago',
  );
  assert.equal(skippedNote([head({ lastStartedAt: 5000 })]), 'Last run started 5000 ago');
  assert.equal(skippedNote([head({ lastStartedAt: null })]), 'No run has started yet');
  assert.equal(skippedNote([head({ lastStartedAt: 5000 }), { status: 'started' }]), '', 'a row says it already');
  assert.equal(skippedNote([head({ lastStartedAt: 5000 }), { status: 'needs-approval' }]), '', 'one waiting on a card started too');
  assert.equal(skippedNote([{ status: 'skipped' }]), '', 'the newest run was not skipped by the check');
  assert.equal(skippedNote([]), '');
});

test('the history row says Skipped, how many times, and the last exit code; the same failure folds too', () => {
  assert.deepEqual(runRow({ status: 'skipped', reason: '“Only run if” exited 2', gate: true, count: 1 }, null), {
    status: 'Skipped',
    tone: 'skipped',
    detail: '“Only run if” exited 2',
  });
  assert.equal(runRow({ status: 'skipped', reason: '“Only run if” exited 1', gate: true, count: 37 }, null).status, 'Skipped 37 times');
  assert.equal(runRow({ status: 'skipped', gate: true, count: 500, atLeast: true }, null).status, 'Skipped 500+ times');
  assert.equal(runRow({ status: 'skipped', gate: true }, null).detail, '');
  assert.equal(runRow({ status: 'skipped', reason: 'other' }, null).detail, '');
  assert.deepEqual(runRow({ status: 'failed', reason: 'took long', count: 12 }, null), {
    status: 'Didn’t start 12 times',
    tone: 'failed',
    detail: 'took long',
  });
  assert.equal(runRow({ status: 'failed', reason: 'x', count: 1 }, null).status, 'Didn’t start');
  assert.equal(runRow({ status: 'failed' }, null).detail, 'Unknown error');
  assert.equal(runRow({ status: 'skipped', gate: true }, null).detail, '');
});

test('a task with a gate is MoPilot’s only, never a native app’s', () => {
  assert.equal(nativeAppOf({ harness: 'codex' }), 'codex-app');
  assert.equal(nativeAppOf({ harness: 'codex', precheck: 'true' }), null);
  assert.equal(storeHomeOf({ harness: 'codex', precheck: 'true' }), 'mopilot');
  assert.equal(nativeAppOf({ harness: 'claude', precheck: '   ' }), 'claude-desktop', 'a blank gate is no gate');
});

const sh = process.platform === 'win32' ? test.skip : test;

sh('exit 0 passes with its output; another exit skips with its code; stderr is kept too', async () => {
  const cwd = os.tmpdir();
  const pass = await runGate('echo hello; echo oops 1>&2', cwd);
  assert.equal(pass.kind, 'pass');
  assert.equal(pass.exitCode, 0);
  assert.match(pass.output, /hello/);
  assert.match(pass.output, /oops/);
  const skip = await runGate('echo no; exit 3', cwd);
  assert.deepEqual([skip.kind, skip.exitCode], ['skip', 3]);
  const env = await runGate('test "$MOPILOT_SCHEDULED_TASK" = t1', cwd, { env: { MOPILOT_SCHEDULED_TASK: 't1' } });
  assert.equal(env.kind, 'pass');
  const where = await runGate('pwd', '/');
  assert.equal(where.output.trim(), '/');
});

sh('a command that runs too long is stopped with its whole group and counts as failed', async () => {
  const started = Date.now();
  const r = await runGate('sleep 30 & sleep 30', os.tmpdir(), { timeoutMs: 100 });
  assert.equal(r.kind, 'timeout');
  assert.ok(Date.now() - started < 5000);
});

sh('a command that cannot start, or a signal that ends it, is an error and not a skip', async () => {
  // a folder that is gone is said as that, never as the shell failing to start
  const bad = await runGate('true', '/definitely/not/a/folder');
  assert.equal(bad.kind, 'error');
  assert.equal(bad.message, 'the task’s folder is gone');
  assert.equal(gateFailure(bad), 'The “Only run if” command could not run: the task’s folder is gone');
  const file = await runGate('true', new URL(import.meta.url).pathname);
  assert.equal(file.message, 'the task’s folder is gone', 'a file is not a folder');
  const killed = await runGate('kill -9 $$', os.tmpdir());
  assert.equal(killed.kind, 'error');
  assert.match(String(killed.message), /stopped by SIGKILL/);
});

test('output past the capture bound is dropped, a spawn that throws fails, the kill is told the pid, and a late event is ignored', async () => {
  const fake = (): any => {
    const c: any = new EventEmitter();
    c.stdout = new EventEmitter();
    c.stderr = new EventEmitter();
    c.pid = 4242;
    return c;
  };
  const child = fake();
  const p = runGate('x', '/', { spawn: (() => child) as any });
  child.stdout.emit('data', Buffer.from('a'.repeat(20_000)));
  child.stderr.emit('data', 'dropped');
  child.emit('close', 0, null);
  child.emit('error', new Error('late'));
  const r = await p;
  assert.equal(r.kind, 'pass');
  assert.equal(r.output.length, 16_000);
  assert.equal(testResult(r).output.length <= GATE_MAX_OUTPUT + 30, true);

  const throwing = await runGate('x', '/', {
    spawn: (() => {
      throw new Error('no shell');
    }) as any,
  });
  assert.deepEqual([throwing.kind, throwing.message], ['error', 'no shell']);
  const odd = await runGate('x', '/', {
    spawn: (() => {
      throw 'plain';
    }) as any,
  });
  assert.equal(odd.message, 'plain');

  const hung = fake();
  const killed: number[] = [];
  const t = await runGate('x', '/', { spawn: (() => hung) as any, timeoutMs: 5, kill: (pid) => void killed.push(pid) });
  assert.equal(t.kind, 'timeout');
  assert.deepEqual(killed, [4242]);
  const noPid = fake();
  noPid.pid = undefined;
  const t2 = await runGate('x', '/', { spawn: (() => noPid) as any, timeoutMs: 5, kill: () => assert.fail('no pid to stop') });
  assert.equal(t2.kind, 'timeout');
  const errored = fake();
  const e = runGate('x', '/', { spawn: (() => errored) as any });
  errored.emit('error', new Error('boom'));
  assert.equal((await e).message, 'boom');
});

test('Windows runs the command in PowerShell, not detached, and the default kill ignores a process that is gone', async () => {
  assert.deepEqual(gateShell('dir', 'win32'), ['powershell.exe', ['-NoLogo', '-NoProfile', '-Command', 'dir']]);
  const seen: any[] = [];
  const child: any = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.pid = 2_147_483_000;
  const r = await runGate('dir', 'C:\\', {
    platform: 'win32',
    isFolder: () => true,
    timeoutMs: 5,
    spawn: ((file: string, args: string[], opts: any) => (seen.push([file, opts.detached]), child)) as any,
  });
  assert.equal(r.kind, 'timeout');
  assert.deepEqual(seen, [['powershell.exe', false]]);
  // Windows has no process groups: the default stop takes the whole tree with taskkill
  const killed: any[][] = [];
  const hung: any = new EventEmitter();
  hung.stdout = new EventEmitter();
  hung.stderr = new EventEmitter();
  hung.pid = 77;
  await runGate('dir', 'C:\\', {
    platform: 'win32',
    isFolder: () => true,
    timeoutMs: 5,
    spawn: (() => hung) as any,
    spawnSync: ((...a: any[]) => killed.push(a)) as any,
  });
  assert.deepEqual(killed[0].slice(0, 2), ['taskkill', ['/pid', '77', '/T', '/F']]);
  const posix: any = new EventEmitter();
  posix.stdout = new EventEmitter();
  posix.stderr = new EventEmitter();
  posix.pid = 2_147_483_000;
  const p = await runGate('x', '/', { platform: 'linux', timeoutMs: 5, spawn: (() => posix) as any });
  assert.equal(p.kind, 'timeout', 'a group that is already gone is not an error');
});

sh('the default kill ends a real group and ignores one that is gone; the shell is the login shell, or sh when none is set', async () => {
  assert.deepEqual(gateShell('echo 1')[1], ['-lc', 'echo 1']);
  const shell = process.env.SHELL;
  delete process.env.SHELL;
  try {
    assert.equal(gateShell('echo 1')[0], '/bin/sh');
  } finally {
    if (shell !== undefined) process.env.SHELL = shell;
  }
  const r = await runGate('sleep 5', os.tmpdir(), { timeoutMs: 50 });
  assert.equal(r.kind, 'timeout');
  // a second stop of a group that is already gone is not an error
  const quick = await runGate('exit 0', os.tmpdir(), { timeoutMs: 1 });
  assert.ok(['pass', 'timeout'].includes(quick.kind));
});
