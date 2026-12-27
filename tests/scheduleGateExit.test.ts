// How the "Only run if" command's own exit decides (electron/platform/scheduleGateRun.cjs): a command that was not found or could not be run is a failure to show, never a quiet skip; a command that leaves something running in the background is answered by its exit; output is read as whole characters; the same environment as a terminal tab, for a run and for Test; and quitting stops what is running.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { EventEmitter } from 'node:events';
import { spawn as realSpawn } from 'node:child_process';
import os from 'node:os';
import { createRequire } from 'node:module';
import { gateFailure } from '../shared/scheduleGate.mjs';

const require = createRequire(import.meta.url);
const { runGate, testResult, stopAllGates } = require('../electron/platform/scheduleGateRun.cjs');
const { processEnds } = require('../electron/platform/endsWithProcess.cjs');
const { runLocalGate, gateEnv } = require('../electron/platform/scheduleGateEnv.cjs');
const shellEnv = require('../electron/platform/env.cjs');
const { register: registerGateIpc } = require('../electron/app/ipc/scheduleGate.cjs');
const { AutomationRunner } = require('../electron/platform/automationRun.cjs');
const { SessionStore } = require('../electron/session/state.cjs');

const sh = process.platform === 'win32' ? test.skip : test;
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

sh('a command that is not found (127) or not allowed to run (126) is a failure with plain words, in a run and in Test', async () => {
  const missing = await runGate('definitely-not-a-command-xyz', os.tmpdir());
  assert.deepEqual([missing.kind, missing.exitCode, missing.message], ['error', 127, 'the command wasn’t found']);
  assert.equal(gateFailure(missing), 'The “Only run if” command could not run: the command wasn’t found');
  assert.equal(testResult(missing).message, 'the command wasn’t found', 'Test says it too');
  const denied = await runGate('exit 126', os.tmpdir());
  assert.deepEqual([denied.kind, denied.exitCode], ['error', 126]);
  assert.match(String(denied.message), /can’t be run \(no permission/);
  const other = await runGate('exit 125', os.tmpdir());
  assert.deepEqual([other.kind, other.exitCode], ['skip', 125], 'any other exit is a skip');
});

sh('the command’s own exit decides: something left running in the background does not make a command that exited 0 a timeout', async () => {
  const started = Date.now();
  const r = await runGate('sleep 30 & echo $!', os.tmpdir(), { timeoutMs: 20_000, graceMs: 100 });
  const pid = Number(r.output.trim());
  try {
    assert.equal(r.kind, 'pass');
    assert.ok(Date.now() - started < 10_000, 'answered long before the timeout');
    assert.ok(pid > 1 && alive(pid), 'what the command left running is its own');
  } finally {
    if (pid > 1) process.kill(pid, 'SIGKILL');
  }
});

/** A child whose output pipes the test feeds itself. */
const child = () => {
  const c: any = new EventEmitter();
  c.stdout = new PassThrough();
  c.stderr = new PassThrough();
  c.pid = 2_147_000_001;
  return c;
};

test('output is read as whole characters: one split over two chunks is not broken', async () => {
  const c = child();
  const p = runGate('x', '/', { spawn: (() => c) as any, isFolder: () => true });
  const euro = Buffer.from('€5 ');
  c.stdout.write(euro.subarray(0, 1));
  c.stdout.write(euro.subarray(1));
  c.stderr.write(Buffer.from('é').subarray(0, 1));
  c.stderr.write(Buffer.from('é').subarray(1));
  await new Promise((r) => setImmediate(r));
  c.emit('exit', 0, null);
  c.emit('close', 0, null);
  assert.equal((await p).output, '€5 é');
});

test('the exit decides after a short grace for the pipes; a command that is gone or was stopped by a signal is an error; a close without an exit decides too', async () => {
  const a = child();
  const first = runGate('x', '/', { spawn: (() => a) as any, isFolder: () => true, graceMs: 5, timeoutMs: 60_000 });
  a.stdout.write('late');
  await new Promise((r) => setImmediate(r));
  a.emit('exit', 3, null);
  assert.deepEqual(
    await first.then((r: any) => [r.kind, r.exitCode, r.output]),
    ['skip', 3, 'late'],
    'no close ever came: the grace ended it',
  );
  const b = child();
  const signalled = runGate('x', '/', { spawn: (() => b) as any, isFolder: () => true, graceMs: 5 });
  b.emit('exit', null, 'SIGTERM');
  assert.match(String((await signalled).message), /stopped by SIGTERM/);
  const c = child();
  const closed = runGate('x', '/', { spawn: (() => c) as any, isFolder: () => true, graceMs: 60_000 });
  c.emit('close', 0, null);
  assert.equal((await closed).kind, 'pass');
  // an exit that comes after the answer (the timeout stopped it) changes nothing
  const d = child();
  const slow = runGate('x', '/', { spawn: (() => d) as any, isFolder: () => true, timeoutMs: 5, kill: () => undefined });
  assert.equal((await slow).kind, 'timeout');
  d.emit('exit', 0, null);
  // and a command that exits is not a timeout: the timer is stopped
  const e = child();
  const quick = runGate('x', '/', { spawn: (() => e) as any, isFolder: () => true, timeoutMs: 30, graceMs: 1 });
  e.emit('exit', 0, null);
  assert.equal((await quick).kind, 'pass');
});

sh(
  'quitting, and the process ending without a quit, stop what is running with its whole group, also a command started too late',
  async (t) => {
    t.after(() => processEnds(false));
    const start = () => {
      let spawned: any;
      const answer = runGate('sleep 30 & sleep 30', os.tmpdir(), {
        timeoutMs: 60_000,
        spawn: ((...a: any[]) => (spawned = (realSpawn as any)(...a))) as any,
      });
      return { answer, pid: spawned.pid as number };
    };
    const gone = async ({ answer, pid }: ReturnType<typeof start>) => {
      assert.equal((await answer).kind, 'error', 'it was ended by a signal: shown, not a skip');
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(alive(pid), false);
      assert.throws(() => process.kill(-pid, 0), /ESRCH/, 'nothing of its group is left');
    };
    for (const stop of [stopAllGates, processEnds]) {
      const running = start();
      await new Promise((r) => setTimeout(r, 200));
      assert.ok(alive(running.pid));
      stop();
      await gone(running);
      stop();
    }
    // the process's exit event has come: what starts now would run on with nobody left to end it
    await gone(start());
  },
);

sh(
  'a command sees the same environment as a terminal tab, in a scheduled run, an event run and Test alike; this app’s own variables stay out',
  async () => {
    shellEnv.setExtraEnv(() => ({ GATE_PROBE: 'seen', ELECTRON_PROBE: 'no' }));
    try {
      assert.equal(process.env.GATE_PROBE, undefined, 'main’s own environment does not have it');
      assert.equal(gateEnv().GATE_PROBE, 'seen');
      assert.equal('ELECTRON_PROBE' in gateEnv(), false);
      const probe = 'test "$GATE_PROBE" = seen && test -z "$ELECTRON_PROBE" && test "$MOPILOT_SCHEDULED_TASK" = t1';
      assert.equal((await runLocalGate(probe, os.tmpdir(), { env: { MOPILOT_SCHEDULED_TASK: 't1' } })).kind, 'pass');
      // Test button: no runner injected
      const handlers = new Map<string, any>();
      registerGateIpc({ handle: (n: string, f: any) => handlers.set(n, f) }, {});
      const tested = await handlers.get('automation:testGate')(
        {},
        'test "$GATE_PROBE" = seen && test "$MOPILOT_SCHEDULED_TASK" = test',
        os.tmpdir(),
      );
      assert.equal(tested.kind, 'pass');
      // a scheduled run and an event run: the runner's default
      const sent: string[] = [];
      const runner = new AutomationRunner({
        prefs: () => ({}),
        usable: async () => true,
        sessions: new SessionStore(),
        send: (_c: string, item: any) => void sent.push(item.text),
        codexThread: async ({ cwd }: { cwd: string }) => ({ id: 'th', cwd }),
        claudeSession: () => undefined,
        acpSession: () => undefined,
        chats: { patchMeta: () => true },
        worktree: async () => assert.fail('no worktree'),
        script: async () => ({ exitCode: 0, output: '' }),
        remember: async () => true,
        started: () => undefined,
        home: os.tmpdir(),
      });
      await runner.run(
        { id: 't1', kind: 'cron', name: 'T', prompt: 'go', cwds: [os.tmpdir()], precheck: probe },
        { unattended: true, gate: true },
      );
      assert.deepEqual(sent, ['go']);
    } finally {
      shellEnv.setExtraEnv(null);
    }
    // a Host uses what it gives its agents: with no base given, this process’s own
    process.env.GATE_HOST_PROBE = 'host';
    try {
      assert.equal((await runGate('test "$GATE_HOST_PROBE" = host', os.tmpdir())).kind, 'pass');
      assert.equal((await runGate('test -z "$GATE_HOST_PROBE"', os.tmpdir(), { baseEnv: { PATH: process.env.PATH } })).kind, 'pass');
    } finally {
      delete process.env.GATE_HOST_PROBE;
    }
  },
);
