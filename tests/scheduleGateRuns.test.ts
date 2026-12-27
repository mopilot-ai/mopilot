// "Only run if" in every place a scheduled time is decided: the run in main (a skip is not a failure, a timeout or a command that can't start is, Run now ignores it, a machine task fired by this Mac is refused), the store and its tools, the Test button's IPC, and a Host that fires the task itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHostSchedules } from '../host/src/schedules.mjs';
import scheduleGateMethod from '../host/src/methods/scheduleGate.mjs';
import { wireTaskOf } from '../shared/host/hostSchedules.mjs';

const require = createRequire(import.meta.url);
const { AutomationRunner } = require('../electron/platform/automationRun.cjs');
const { RunSkipped, Scheduler } = require('../electron/platform/scheduler.cjs');
const { SessionStore } = require('../electron/session/state.cjs');
const { register: registerGateIpc, folderOf } = require('../electron/app/ipc/scheduleGate.cjs');
const { createHostSchedules: appHostSchedules } = require('../electron/host/hostSchedules.cjs');
const { RRule } = require('rrule');
const { scheduleRules } = require('../shared/schedule.mjs');
function runnerWith(gate?: any, extra: any = {}) {
  const gates: any[] = [];
  const sent: any[] = [];
  const runner = new AutomationRunner({
    prefs: () => ({}),
    usable: async () => true,
    sessions: new SessionStore(),
    send: (chatId: string, item: any) => void sent.push([chatId, item.text]),
    codexThread: async ({ cwd }: { cwd: string }) => ({ id: `thread-${sent.length + 1}`, cwd }),
    claudeSession: () => undefined,
    acpSession: () => undefined,
    chats: { patchMeta: () => true },
    worktree: async () => assert.fail('no worktree'),
    script: async () => ({ exitCode: 0, output: '' }),
    remember: async () => true,
    started: () => undefined,
    home: '/home/me',
    gate: async (...a: any[]) => (gates.push(a), gate ?? { kind: 'pass', exitCode: 0, output: '' }),
    ...extra,
  });
  return { runner, gates, sent };
}
const task = (o: any = {}) => ({ id: 't1', kind: 'cron', name: 'T', prompt: 'do it', cwds: ['/proj'], precheck: 'test -f x', ...o });

test('a scheduled time whose gate exits 0 runs; the command ran in the task folder with no chat made first', async () => {
  const w = runnerWith({ kind: 'pass', exitCode: 0, output: 'a.ts' });
  const id = await w.runner.run(task(), { unattended: true, gate: true });
  assert.deepEqual(w.gates, [['test -f x', '/proj', { env: { MOPILOT_SCHEDULED_TASK: 't1' } }]]);
  assert.deepEqual(w.sent, [[id, 'do it']], 'output is not added unless asked');
  const withOut = runnerWith({ kind: 'pass', exitCode: 0, output: 'a.ts' });
  await withOut.runner.run(task({ precheck_output: true }), { unattended: true, gate: true });
  assert.match(withOut.sent[0][1], /^do it\n\n.*printed the text below[\s\S]*a\.ts/);
  const home = runnerWith();
  await home.runner.run(task({ cwds: undefined }), { unattended: true, gate: true });
  assert.equal(home.gates[0][1], '/home/me');
});

test('a gate that exits non-zero skips the time with its code and starts no chat', async () => {
  const w = runnerWith({ kind: 'skip', exitCode: 1, output: '' });
  await assert.rejects(
    w.runner.run(task(), { unattended: true, gate: true }),
    (e: any) => e instanceof RunSkipped && e.reason === 'gate-exit:1',
  );
  assert.deepEqual(w.sent, []);
  const none = runnerWith({ kind: 'skip', exitCode: null, output: '' });
  await assert.rejects(none.runner.run(task(), { unattended: true, gate: true }), (e: any) => e.reason === 'gate-exit:1');
});

test('a gate that times out or cannot start fails the run with the reason, never hides it', async () => {
  const slow = runnerWith({ kind: 'timeout', exitCode: null, output: '' });
  await assert.rejects(slow.runner.run(task(), { unattended: true, gate: true }), /took over 60 seconds/);
  const broken = runnerWith({ kind: 'error', exitCode: null, output: '', message: 'spawn ENOENT' });
  await assert.rejects(broken.runner.run(task(), { unattended: true, gate: true }), /could not run: spawn ENOENT/);
  assert.deepEqual(broken.sent, []);
});

test('Run now, a task with no gate and a blank gate never run the command; a machine task fired by this Mac with no Host to ask is refused', async () => {
  const w = runnerWith({ kind: 'skip', exitCode: 1, output: '' });
  await w.runner.run(task(), { unattended: false });
  await w.runner.run(task({ precheck: undefined }), { unattended: true, gate: true });
  await w.runner.run(task({ precheck: '  ' }), { unattended: true, gate: true });
  assert.deepEqual(w.gates, []);
  assert.equal(w.sent.length, 3);
  const m = runnerWith();
  await assert.rejects(
    m.runner.run(task({ host_id: 'box' }), { unattended: true, gate: true }),
    /Host isn’t available, so the “Only run if” check can’t run on its machine and the run didn’t start/,
  );
  assert.deepEqual(m.gates, []);
});

test('the default gate is the real command runner', async () => {
  const sent: any[] = [];
  const { gate: _unused, ...rest } = {} as any;
  const runner = runnerWith(undefined, { gate: undefined, send: (c: string, i: any) => void sent.push(i.text) }).runner;
  if (process.platform !== 'win32') {
    await assert.rejects(
      runner.run(task({ cwds: [os.tmpdir()], precheck: 'exit 4' }), { unattended: true, gate: true }),
      (e: any) => e.reason === 'gate-exit:4',
    );
    await runner.run(task({ cwds: [os.tmpdir()], precheck: 'true' }), { unattended: true, gate: true });
    assert.equal(sent.length, 1);
  }
  void rest;
});

test('the scheduler records a gate skip as skipped with its reason, and a time is not run again', async () => {
  const claimed: any[] = [];
  const updated: any[] = [];
  const skippedCalls: any[] = [];
  const a = { id: 't1', status: 'ACTIVE', rrule: 'FREQ=MINUTELY;INTERVAL=1', created_at: 0, schedule_from: 0, harness: 'codex' };
  const s = new Scheduler({
    enabled: () => true,
    list: async () => [a],
    validate: async (x: any) => x,
    run: async () => {
      throw new RunSkipped('gate-exit:2');
    },
    sessions: { all: () => [], has: () => false, get: () => ({}) },
    ledger: {
      baseline: async () => 0,
      latest: async () => 0,
      lastRun: async () => null,
      claim: async (...c: any[]) => (claimed.push(c), c[2]),
      update: async (...u: any[]) => void updated.push(u),
      release: async () => undefined,
    },
    skipped: (...c: any[]) => void skippedCalls.push(c),
    now: () => Date.UTC(2026, 10, 4, 9, 0, 30),
    tickMs: 0,
  });
  await s.tick();
  assert.equal(updated[0][2].status, 'skipped');
  assert.equal(updated[0][2].reason, 'gate-exit:2');
  assert.equal(skippedCalls[0][2], 'gate-exit:2');
});

test('the preload declares the Test button’s call', () => {
  const bridge = require('../electron/bridge/automation.cjs');
  const { invoke } = require('../electron/bridge/spec.cjs');
  assert.deepEqual(bridge.testGate, invoke('automation:testGate', 3));
});

test('the Test button runs the command once in the task folder (or home) and answers its exit code and cut output; empty or bad text is refused', async () => {
  const handlers = new Map<string, any>();
  const calls: any[] = [];
  registerGateIpc(
    { handle: (n: string, f: any) => handlers.set(n, f) },
    {},
    async (...a: any[]) => (calls.push(a), { kind: 'skip', exitCode: 2, output: 'x'.repeat(5000) }),
  );
  const test = handlers.get('automation:testGate');
  const r = await test({}, '  ls  ', os.tmpdir());
  assert.equal(r.exitCode, 2);
  assert.ok(r.output.length < 4100);
  assert.deepEqual(calls[0], ['ls', os.tmpdir(), { env: { MOPILOT_SCHEDULED_TASK: 'test' } }]);
  // a folder that is gone is the run's to say (the same words as a scheduled run), not the home folder's
  await test({}, 'ls', '/not/a/folder');
  assert.equal(calls[1][1], '/not/a/folder');
  await test({}, 'ls', undefined);
  assert.equal(calls[2][1], os.homedir(), 'a task with no folder runs in the home folder, as a run does');
  assert.equal(folderOf(''), os.homedir());
  await assert.rejects(test({}, '   ', ''), /Enter a command/);
  await assert.rejects(test({}, 'a\0b', ''), /null character/);
  await assert.rejects(test({}, 5, ''), /must be text/);
});

test('the Test button for a task on a machine runs there, in its folder there, and only on a machine that says it knows the check', async () => {
  const handlers = new Map<string, any>();
  const asked: any[] = [];
  const localRuns: any[] = [];
  let row: any = { scheduleGate: true };
  let host: any = {
    connect: async () => undefined,
    scheduleGateCheck: async (p: any) => (asked.push(p), { kind: 'skip', exitCode: 3, output: 'there' }),
  };
  registerGateIpc(
    { handle: (n: string, f: any) => handlers.set(n, f) },
    { live: { machineChats: { hostFor: (id: string) => (id === 'box' ? host : null), rowOf: () => row } } },
    async (...a: any[]) => (localRuns.push(a), { kind: 'pass', exitCode: 0, output: '' }),
  );
  const test = handlers.get('automation:testGate');
  assert.deepEqual(await test({}, ' ls ', '/srv/app', 'box'), { kind: 'skip', exitCode: 3, output: 'there' });
  assert.deepEqual(asked, [{ command: 'ls', cwd: '/srv/app' }]);
  assert.deepEqual(localRuns, [], 'nothing ran on this Mac');
  await assert.rejects(test({}, 'ls', '', 'box'), /Pick the task’s folder on the machine first/);
  await assert.rejects(test({}, 'ls', '/srv', 'gone'), /isn’t in your list any more/);
  row = {};
  await assert.rejects(test({}, 'ls', '/srv', 'box'), /can’t check “Only run if” yet/);
  row = { scheduleGate: true };
  host = { connect: async () => undefined };
  await assert.rejects(test({}, 'ls', '/srv', 'box'), /can’t check “Only run if” yet/);
  host = { connect: () => Promise.reject(new Error('no route')), scheduleGateCheck: async () => assert.fail('not asked') };
  await assert.rejects(test({}, 'ls', '/srv', 'box'), /can’t be reached/);
  host = {
    connect: async () => undefined,
    scheduleGateCheck: async () => {
      throw new Error('the link dropped');
    },
  };
  await assert.rejects(test({}, 'ls', '/srv', 'box'), /didn’t answer the check: the link dropped/);
  registerGateIpc({ handle: (n: string, f: any) => handlers.set(n, f) }, undefined, async () => ({
    kind: 'pass',
    exitCode: 0,
    output: '',
  }));
  await assert.rejects(handlers.get('automation:testGate')({}, 'ls', '/srv', 'box'), /isn’t in your list any more/);
});

test('a Host tests a command in a folder on its machine, with the same runner, and says when the folder is not there', async () => {
  const ran: any[] = [];
  const method = hostMethod({ gate: async (...a: any[]) => (ran.push(a), { kind: 'pass', exitCode: 0, output: 'ok' }) });
  const run = method.handlers['host.scheduleGateCheck'];
  assert.deepEqual(await run({ command: '  true  ', cwd: os.tmpdir() }), { kind: 'pass', exitCode: 0, output: 'ok' });
  assert.deepEqual(ran, [['true', os.tmpdir(), { env: { MOPILOT_SCHEDULED_TASK: 'test' } }]]);
  // a run this Mac starts there names its task
  await run({ command: 'true', cwd: os.tmpdir(), task: 'n' });
  assert.deepEqual(ran[1][2], { env: { MOPILOT_SCHEDULED_TASK: 'n' } });
  ran.length = 1;
  await assert.rejects(
    run({ command: 'true', cwd: '/not/a/folder' }),
    (e: any) => e.code === 'directory_missing' && /not on this machine/.test(e.message),
  );
  assert.equal(ran.length, 1);
  // the real runner, with no injected one
  if (process.platform !== 'win32') {
    const real = hostMethod().handlers['host.scheduleGateCheck'];
    assert.deepEqual((await real({ command: 'echo hi; exit 5', cwd: os.tmpdir() })).exitCode, 5);
  }
  // the wire: the parser, the feature and what it needs
  const { parseParams, FEATURES, REQUIRES } = await import('../shared/host/schema.mjs');
  assert.deepEqual(parseParams('host.scheduleGateCheck', { command: 'ls', cwd: '/srv' }), { command: 'ls', cwd: '/srv' });
  assert.throws(() => parseParams('host.scheduleGateCheck', { command: ' ', cwd: '/srv' }), /Enter a command/);
  assert.throws(() => parseParams('host.scheduleGateCheck', { command: 'a\0b', cwd: '/srv' }), /null character/);
  assert.throws(() => parseParams('host.scheduleGateCheck', { command: 'ls', cwd: '' }), /isn't a folder/);
  assert.deepEqual(parseParams('host.scheduleGateCheck', { command: 'ls', cwd: '/srv', task: 't1' }), {
    command: 'ls',
    cwd: '/srv',
    task: 't1',
  });
  assert.throws(() => parseParams('host.scheduleGateCheck', { command: 'ls', cwd: '/srv', task: 'a/b' }), /task id/);
  assert.ok(FEATURES.includes('scheduleGate'));
  assert.deepEqual(REQUIRES['host.scheduleGateCheck'], ['scheduleGate']);
  // a Host says it in its status, and the registry and the machine row carry it
  const { hostStatus } = await import('../host/src/status.mjs');
  assert.equal(hostStatus({ running: true }).scheduleGate, true);
  const remote = require('../electron/host/remoteSchedules.cjs').scheduleCalls((m: string, p: object) => Promise.resolve([m, p]));
  assert.deepEqual(await remote.scheduleGateCheck({ command: 'ls', cwd: '/srv' }), [
    'host.scheduleGateCheck',
    { command: 'ls', cwd: '/srv' },
  ]);
});

const hostMethod = (deps?: any) => (scheduleGateMethod as any)(deps) as { handlers: Record<string, (p: any) => Promise<any>> };
const rules = scheduleRules(RRule);
const T0 = Date.UTC(2026, 10, 4, 9, 0, 30);
function hostWorld(t: any, gate: any, o: { ready?: any; tasks?: any } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'host-gate-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const started: any[] = [];
  const gates: any[] = [];
  const s = createHostSchedules({
    file: path.join(dir, 'schedules.json'),
    rules,
    start: async (p: any) => void started.push(p),
    ready: o.ready ?? (async () => ({ ok: true })),
    mintChatId: (h: string) => `acp:${h}:c1`,
    now: () => T0,
    report: () => undefined,
    gate: async (...a: any[]) => (gates.push(a), typeof gate === 'function' ? gate() : gate),
  });
  s.sync([
    wireTaskOf({
      id: 'n',
      rrule: 'FREQ=MINUTELY;INTERVAL=1',
      zone: 'UTC',
      prompt: 'go',
      harness: 'kimi',
      cwd: '/srv/app',
      status: 'ACTIVE',
      scheduleFrom: 0,
      gate: 'test -f x',
      ...(o.tasks ?? {}),
    }),
  ]);
  return { s, started, gates };
}

test('a Host runs the gate in the task folder before each time: exit 0 starts the run, with the output when asked', async (t) => {
  const w = hostWorld(t, { kind: 'pass', exitCode: 0, output: 'hello' });
  await w.s.tick();
  assert.deepEqual(w.gates[0], ['test -f x', '/srv/app', { env: { MOPILOT_SCHEDULED_TASK: 'n' } }]);
  assert.equal(w.started[0].task.prompt, 'go');
  const out = hostWorld(t, { kind: 'pass', exitCode: 0, output: 'hello' }, { tasks: { gateOutput: true } });
  await out.s.tick();
  assert.match(out.started[0].task.prompt, /^go\n\n[\s\S]*hello/);
});

test('a Host with no injected runner runs the real command in the task folder', async (t) => {
  if (process.platform === 'win32') return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'host-real-gate-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const s = createHostSchedules({
    file: path.join(dir, 'schedules.json'),
    rules,
    start: async () => assert.fail('the command exits 2'),
    ready: async () => ({ ok: true }),
    now: () => T0,
    report: () => undefined,
  });
  s.sync([wireTaskOf({ ...wireBase(), gate: 'exit 2', cwd: dir, rrule: 'FREQ=MINUTELY;INTERVAL=1' })]);
  await s.tick();
  assert.equal(s.runs(0).runs[0].reason, 'gate-exit:2');
});

test('a Host records a non-zero gate as skipped, a timeout as failed, and neither starts a chat', async (t) => {
  const skip = hostWorld(t, { kind: 'skip', exitCode: 1, output: '' });
  await skip.s.tick();
  assert.deepEqual(skip.started, []);
  assert.deepEqual(
    skip.s.runs(0).runs.map((r: any) => [r.status, r.reason]),
    [['skipped', 'gate-exit:1']],
  );
  const nullCode = hostWorld(t, { kind: 'skip', exitCode: null, output: '' });
  await nullCode.s.tick();
  assert.equal(nullCode.s.runs(0).runs[0].reason, 'gate-exit:1');
  const slow = hostWorld(t, { kind: 'timeout', exitCode: null, output: '' });
  await slow.s.tick();
  const [run] = slow.s.runs(0).runs;
  assert.equal(run.status, 'failed');
  assert.match(String(run.reason), /took over 60 seconds/);
  assert.deepEqual(slow.started, []);
  const notReady = hostWorld(t, { kind: 'pass', exitCode: 0, output: '' }, { ready: async () => ({ ok: false, reason: 'not signed in' }) });
  await notReady.s.tick();
  assert.equal(notReady.s.runs(0).runs[0].reason, 'not signed in');
});

test('a gate on the wire is checked and kept; the app sends a task’s gate to the machine that fires it', async () => {
  assert.equal(wireTaskOf({ ...wireBase(), gate: 'true' }).gate, 'true');
  assert.equal('gate' in wireTaskOf(wireBase()), false);
  assert.equal(wireTaskOf({ ...wireBase(), gate: 'true', gateOutput: true }).gateOutput, true);
  assert.equal('gateOutput' in wireTaskOf({ ...wireBase(), gate: 'true', gateOutput: false }), false);
  assert.equal('gateOutput' in wireTaskOf({ ...wireBase(), gateOutput: true }), false, 'no command, nothing to add');
  assert.throws(() => wireTaskOf({ ...wireBase(), gate: '  ' }), /command/);
  assert.throws(() => wireTaskOf({ ...wireBase(), gate: 'a\0b' }), /null character/);
  assert.throws(() => wireTaskOf({ ...wireBase(), gate: 'true', gateOutput: 'yes' }), /yes or no/);
  assert.throws(() => wireTaskOf({ ...wireBase(), gate: 3 }), /must be text/);

  const synced: any[] = [];
  const s = appHostSchedules({
    file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'app-gate-')), 'h.json'),
    tasks: async () => [
      {
        id: 'a',
        name: 'A',
        prompt: 'p',
        rrule: 'FREQ=DAILY',
        status: 'ACTIVE',
        harness: 'claude',
        host_id: 'box',
        cwds: ['/srv'],
        precheck: 'true',
        precheck_output: true,
      },
      {
        id: 'c',
        name: 'C',
        prompt: 'p',
        rrule: 'FREQ=DAILY',
        status: 'ACTIVE',
        harness: 'claude',
        host_id: 'box',
        cwds: ['/srv'],
        precheck: 'true',
      },
      { id: 'b', name: 'B', prompt: 'p', rrule: 'FREQ=DAILY', status: 'ACTIVE', harness: 'claude', host_id: 'box', cwds: ['/srv'] },
    ],
    hostFor: () => ({
      state: () => 'online',
      scheduleSync: async (p: any) => void synced.push(p.tasks),
      scheduleRuns: async () => ({ runs: [], next: 0, store: 's' }),
    }),
    rowOf: () => ({ scheduleGate: true, harnesses: [{ id: 'claude', detected: true, signedIn: true }] }),
    handled: async () => 0,
    adopt: async () => undefined,
    zone: () => 'UTC',
    report: () => undefined,
  });
  await s.syncMachine('box');
  assert.equal(synced[0][0].gate, 'true');
  assert.equal(synced[0][0].gateOutput, true);
  assert.equal('gate' in synced[0][2], false);
  assert.equal(synced[0][1].gate, 'true');
  assert.equal('gateOutput' in synced[0][1], false);
});

const wireBase = () => ({
  id: 'n',
  rrule: 'FREQ=DAILY',
  zone: 'UTC',
  prompt: 'p',
  harness: 'claude',
  cwd: '/srv',
  status: 'ACTIVE',
  scheduleFrom: 0,
});

test('a task with a command is never sent to a Host that does not say it knows the check, nor one whose command MoPilot did not sign; this Mac then refuses its runs, visibly', async () => {
  const synced: any[][] = [];
  const mk = (row: any, over: any = {}) =>
    appHostSchedules({
      file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'app-old-')), 'h.json'),
      tasks: async () => [
        {
          id: 'g',
          name: 'G',
          prompt: 'p',
          rrule: 'FREQ=DAILY',
          status: 'ACTIVE',
          harness: 'claude',
          host_id: 'box',
          cwds: ['/srv'],
          precheck: 'true',
          ...over,
        },
        { id: 'p', name: 'P', prompt: 'p', rrule: 'FREQ=DAILY', status: 'ACTIVE', harness: 'claude', host_id: 'box', cwds: ['/srv'] },
      ],
      hostFor: () => ({
        state: () => 'online',
        scheduleSync: async (p: any) => void synced.push(p.tasks.map((t: any) => t.id)),
        scheduleRuns: async () => ({ runs: [], next: 0, store: 's' }),
      }),
      rowOf: () => ({ ...row, harnesses: [{ id: 'claude', detected: true, signedIn: true }] }),
      handled: async () => 0,
      adopt: async () => undefined,
      zone: () => 'UTC',
      report: () => undefined,
    });
  // an older Host drops a field it does not know and would fire the task at every time: only the plain task goes
  await mk({}).syncMachine('box');
  await mk({ scheduleGate: false }).syncMachine('box');
  assert.deepEqual(synced, [['p'], ['p']]);
  // a command nobody at MoPilot signed
  await mk({ scheduleGate: true }, { precheck_trusted: false }).syncMachine('box');
  assert.deepEqual(synced[2], ['p']);
  await mk({ scheduleGate: true }, { precheck_trusted: true }).syncMachine('box');
  assert.deepEqual(synced[3], ['g', 'p']);
  // so this Mac fires it, and its run says why it did not start
  const w = runnerWith();
  await assert.rejects(w.runner.run(task({ host_id: 'box' }), { unattended: true, gate: true }), /Host isn’t available/);
  assert.deepEqual(w.gates, []);
  assert.equal(w.sent.length, 0);
});

test('a command MoPilot did not sign never runs by itself, and the run says how to allow it; Run now is the person asking', async () => {
  const w = runnerWith({ kind: 'pass', exitCode: 0, output: '' });
  await assert.rejects(
    w.runner.run(task({ precheck_trusted: false }), { unattended: true, gate: true }),
    /changed outside MoPilot[\s\S]*save it to allow it/,
  );
  assert.deepEqual(w.gates, []);
  assert.deepEqual(w.sent, []);
  await w.runner.run(task({ precheck_trusted: false }), { unattended: false });
  await w.runner.run(task({ precheck_trusted: true }), { unattended: true, gate: true });
  assert.equal(w.gates.length, 1);
});

/** A scheduler over tasks whose runs the test releases itself. */
