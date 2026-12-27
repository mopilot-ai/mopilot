// "Only run if" for a task on a machine that uses this Mac's sign-in: this Mac asks the machine to run the command in the task's folder there before it starts the run, and decides as for a task here; a machine it cannot ask fails the run, never runs it unchecked and never queues it. And a Host that checks several tasks at once keeps each run it is starting, so a stop loses none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHostSchedules, trimRuns } from '../host/src/schedules.mjs';
import { wireTaskOf } from '../shared/host/hostSchedules.mjs';
import { useFakeClock } from './support/ports/clock.ts';

const require = createRequire(import.meta.url);
const { AutomationRunner } = require('../electron/platform/automationRun.cjs');
const { RunSkipped } = require('../electron/platform/scheduler.cjs');
const { SessionStore } = require('../electron/session/state.cjs');
const { machineGateOf } = require('../electron/app/machineGate.cjs');
const { RRule } = require('rrule');
const { scheduleRules } = require('../shared/schedule.mjs');

function setup(o: { machineGate?: any; noMachineGate?: boolean } = {}) {
  const calls: any = { asked: [], starts: [], sends: [], local: [] };
  const machine = {
    newChatId: (h: string) => `acp:${h}:n${calls.starts.length + 1}`,
    readiness: () => ({ ok: true, by: 'machine' }),
    start: async (q: any) => (calls.starts.push(q), { chatId: q.chatId }),
    send: async (chatId: string, item: any) => (calls.sends.push([chatId, item.text]), { action: 'started', id: 'k' }),
  };
  const runner = new AutomationRunner({
    prefs: () => ({}),
    usable: async () => assert.fail('this Mac’s harness is not asked'),
    sessions: new SessionStore(),
    send: (...a: any[]) => void calls.local.push(a),
    codexThread: async () => assert.fail('no thread here'),
    claudeSession: () => assert.fail('no session here'),
    acpSession: () => assert.fail('no session here'),
    chats: { patchMeta: () => true },
    worktree: async () => assert.fail('no worktree'),
    script: async () => ({ exitCode: 0, output: '' }),
    remember: async () => true,
    started: () => undefined,
    machine: () => machine,
    ...(o.noMachineGate
      ? {}
      : { machineGate: o.machineGate ?? (async (...a: any[]) => (calls.asked.push(a), { kind: 'pass', exitCode: 0, output: '' })) }),
    home: '/home/me',
  });
  return { runner, calls };
}
const task = (over: any = {}) => ({
  id: 't1',
  kind: 'cron',
  name: 'Nightly',
  prompt: 'run the tests',
  host_id: 'box',
  harness: 'claude',
  cwds: ['/srv/app'],
  precheck: 'test -f ready',
  ...over,
});
const gate = { unattended: true, gate: true };

test('this Mac asks the machine to run the command in the task’s folder there, with the task’s id, before the run starts there', async () => {
  const t = setup();
  const id = await t.runner.run(task(), gate);
  assert.deepEqual(t.calls.asked, [['box', { command: 'test -f ready', cwd: '/srv/app', task: 't1' }]]);
  assert.deepEqual(
    t.calls.starts.map((s: any) => s.folder),
    ['/srv/app'],
  );
  assert.deepEqual(t.calls.sends, [[id, 'run the tests']], 'no output unless the task asks for it');
  assert.deepEqual(t.calls.local, [], 'nothing ran or started on this Mac');
});

test('exit 0 with the output the task asks for adds it to the prompt as quoted data', async () => {
  const t = setup({ machineGate: async () => ({ kind: 'pass', exitCode: 0, output: 'three files changed' }) });
  const id = await t.runner.run(task({ precheck_output: true }), gate);
  assert.match(t.calls.sends[0][1], /^run the tests\n\n[\s\S]*printed the text below[\s\S]*three files changed/);
  assert.equal(t.calls.sends[0][0], id);
});

test('a non-zero exit skips the time with its code, and a timeout or a command that cannot start there fails the run; no chat starts on the machine', async () => {
  const skipped = setup({ machineGate: async () => ({ kind: 'skip', exitCode: 3, output: '' }) });
  await assert.rejects(skipped.runner.run(task(), gate), (e: any) => e instanceof RunSkipped && e.reason === 'gate-exit:3');
  const slow = setup({ machineGate: async () => ({ kind: 'timeout', exitCode: null, output: '' }) });
  await assert.rejects(slow.runner.run(task(), gate), /took over 60 seconds/);
  const missing = setup({ machineGate: async () => ({ kind: 'error', exitCode: 127, output: '', message: 'the command wasn’t found' }) });
  await assert.rejects(missing.runner.run(task(), gate), /could not run: the command wasn’t found/);
  for (const t of [skipped, slow, missing]) assert.deepEqual([t.calls.starts, t.calls.sends], [[], []]);
});

test('a machine that cannot be asked fails the run with the reason: never run unchecked, never queued', async () => {
  const away = setup({
    machineGate: async () => {
      throw new Error('Build box can’t be reached');
    },
  });
  await assert.rejects(away.runner.run(task(), gate), /Build box can’t be reached, so the run didn’t start\./);
  assert.deepEqual([away.calls.starts, away.calls.sends], [[], []], 'nothing was started or kept for later');
  const odd = setup({ machineGate: async () => Promise.reject('plain words.') });
  await assert.rejects(odd.runner.run(task(), gate), /^Error: plain words, so the run didn’t start\.$/);
  const old = setup({
    machineGate: async () => {
      throw new Error('Build box can’t check “Only run if” yet.');
    },
  });
  await assert.rejects(old.runner.run(task(), gate), /yet, so the run didn’t start\.$/, 'no doubled full stop');
  const none = setup({ noMachineGate: true });
  await assert.rejects(none.runner.run(task(), gate), /Host isn’t available, so the “Only run if” check can’t run on its machine/);
  await assert.rejects(none.runner.run(task({ cwds: [] }), gate), /Pick a folder on the machine/);
  const plain = await none.runner.run(task({ precheck: undefined }), gate).then(() => 'ran');
  assert.equal(plain, 'ran', 'a task with no command is not checked');
  // Run now is the person asking: no check, also on a machine
  await none.runner.run(task(), { unattended: false });
  assert.deepEqual(none.calls.asked, []);
});

test('machineGateOf asks only a machine that is listed, knows the check and answers; every refusal says why', async () => {
  const asked: any[] = [];
  let row: any = { name: 'Build box', scheduleGate: true };
  let host: any = {
    connect: async () => undefined,
    scheduleGateCheck: async (p: any) => (asked.push(p), { kind: 'pass', exitCode: 0, output: 'x' }),
  };
  let machines: any = { rowOf: () => row, hostFor: () => host };
  const ask = machineGateOf(() => machines);
  assert.deepEqual(await ask('box', { command: 'c', cwd: '/s', task: 'n' }), { kind: 'pass', exitCode: 0, output: 'x' });
  assert.deepEqual(asked, [{ command: 'c', cwd: '/s', task: 'n' }]);
  row = { scheduleGate: true };
  host = { connect: async () => undefined, scheduleGateCheck: async () => Promise.reject('plain') };
  await assert.rejects(ask('box', { command: 'c', cwd: '/s' }), /This machine didn’t answer the check: plain/);
  machines = undefined;
  await assert.rejects(ask('box', { command: 'c', cwd: '/s' }), /isn’t in your list any more/);
  machines = { rowOf: () => null, hostFor: () => host };
  await assert.rejects(ask('box', { command: 'c', cwd: '/s' }), /isn’t in your list any more/);
});

test('a machine nothing else talks to has no connection yet: the check makes it first, and one that does not come up in time can’t be reached', async (t) => {
  const clock = useFakeClock(t);
  let up = false;
  const asked: any[] = [];
  const host: any = {
    connect: async () => void (up = true),
    scheduleGateCheck: async (p: any) => (asked.push([up, p.command]), { kind: 'pass', exitCode: 0, output: '' }),
  };
  const ask = machineGateOf(() => ({ rowOf: () => ({ name: 'Build box', scheduleGate: true }), hostFor: () => host }));
  await ask('box', { command: 'c', cwd: '/s' });
  assert.deepEqual(asked, [[true, 'c']], 'asked once the connection was up');
  assert.equal(clock.pending, 0, 'no timer is left');

  // a machine that is away never answers: the run fails with the reason, it does not wait for ever
  host.connect = () => new Promise(() => undefined);
  const away = assert.rejects(ask('box', { command: 'c', cwd: '/s' }), /^Error: Build box can’t be reached$/);
  await new Promise((r) => setImmediate(r));
  clock.advance(15_000);
  await away;
  // removed from the list meanwhile
  host.connect = () => {
    throw new Error('This Host was disposed.');
  };
  await assert.rejects(ask('box', { command: 'c', cwd: '/s' }), /^Error: Build box can’t be reached$/);
  assert.equal(asked.length, 1, 'never asked without a connection');
});

// ---- a Host that starts several runs at once

const rules = scheduleRules(RRule);
const T0 = Date.UTC(2026, 10, 4, 9, 0, 30);
const wire = (id: string, extra: object = {}) =>
  wireTaskOf({
    id,
    rrule: 'FREQ=MINUTELY;INTERVAL=1',
    zone: 'UTC',
    prompt: 'go',
    harness: 'kimi',
    cwd: '/srv/app',
    status: 'ACTIVE',
    scheduleFrom: 0,
    ...extra,
  });
const hostAt = (file: string, o: any = {}) =>
  createHostSchedules({
    file,
    rules,
    start: o.start ?? (async () => undefined),
    ready: async () => ({ ok: true }),
    mintChatId: (h: string) => `acp:${h}:${Math.random().toString(36).slice(2)}`,
    now: () => T0,
    report: () => undefined,
    gate: async () => ({ kind: 'pass', exitCode: 0, output: '' }),
    ...o.more,
  });
const tmp = (t: any) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'host-pending-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'schedules.json');
};
const settle = () => new Promise((r) => setTimeout(r, 60));

test('two runs starting at once are both kept; a Host that stops then tells each of them when it is back', async (t) => {
  const file = tmp(t);
  const started: string[] = [];
  const first = hostAt(file, {
    start: (p: any) => (started.push(p.task.id), new Promise(() => undefined)),
    more: { gate: async () => ({ kind: 'pass', exitCode: 0, output: '' }) },
  });
  // both have a command, so their checks run beside each other, and both are starting when the Host stops
  first.sync([wire('a', { gate: 'true' }), wire('b', { gate: 'true' })]);
  await settle();
  assert.deepEqual(started.sort(), ['a', 'b']);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(Object.keys(saved.pending).sort(), ['a', 'b'], 'each run being started is kept by its task');
  const back = hostAt(file);
  const runs = back.runs(0).runs;
  assert.deepEqual(runs.map((r: any) => [r.taskId, r.status]).sort(), [
    ['a', 'failed'],
    ['b', 'failed'],
  ]);
  assert.ok(runs.every((r: any) => /restarted while starting/.test(r.reason) && r.chatId));
  // told once: another start of the file finds nothing left
  assert.equal(hostAt(file).runs(0).runs.length, 2);
});

test('a run that finishes starting clears only its own claim; the other is still told after a stop', async (t) => {
  const file = tmp(t);
  const release: Record<string, () => void> = {};
  const s = hostAt(file, {
    start: (p: any) => new Promise<void>((resolve) => (release[p.task.id] = resolve)),
  });
  s.sync([wire('a', { gate: 'true' }), wire('b', { gate: 'true' })]);
  await settle();
  release.a();
  await settle();
  const back = hostAt(file);
  assert.deepEqual(
    back
      .runs(0)
      .runs.map((r: any) => [r.taskId, r.status])
      .sort(),
    [
      ['a', 'started'],
      ['b', 'failed'],
    ],
    'a started on its own; b, still starting at the stop, is told',
  );
});

test('a Host of an older build kept one run being started: it is read once as that task’s', async (t) => {
  const file = tmp(t);
  const s = hostAt(file);
  s.sync([wire('a')]);
  await settle();
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(
    file,
    JSON.stringify({ ...saved, pending: { taskId: 'old', scheduledFor: 5, harness: 'kimi', cwd: '/x', chatId: 'acp:kimi:c' } }),
  );
  const runs = hostAt(file).runs(0).runs;
  assert.deepEqual(
    runs.filter((r: any) => r.taskId === 'old').map((r: any) => [r.status, r.chatId]),
    [['failed', 'acp:kimi:c']],
  );
  fs.writeFileSync(file, JSON.stringify({ ...saved, pending: ['nonsense'] }));
  assert.equal(
    hostAt(file)
      .runs(0)
      .runs.filter((r: any) => r.status === 'failed').length,
    0,
    'anything else is nothing in flight',
  );
  fs.writeFileSync(
    file,
    JSON.stringify({
      ...saved,
      pending: { a: null, b: 'x', c: { taskId: 'c', scheduledFor: 1, harness: 'kimi', cwd: '/x', chatId: 'acp:kimi:z' } },
    }),
  );
  assert.deepEqual(
    hostAt(file)
      .runs(0)
      .runs.filter((r: any) => r.status === 'failed')
      .map((r: any) => r.taskId),
    ['c'],
  );
});

test('stopping a Host stops the commands that are running; old skips go first when it keeps more runs than it can', async (t) => {
  let stops = 0;
  const s = hostAt(tmp(t), { more: { stopGates: () => void (stops += 1) } });
  const stop = s.start();
  stop();
  assert.equal(stops, 1);
  // the real one, with nothing running, is harmless
  hostAt(tmp(t)).start()();
  const runs: any[] = [];
  for (let i = 1; i <= 10; i += 1) runs.push({ seq: i, status: i % 3 === 0 ? 'started' : 'skipped' });
  trimRuns(runs as any, 6);
  assert.deepEqual(
    runs.map((r) => r.seq),
    [3, 6, 7, 8, 9, 10],
    'the oldest skips left, the runs that started stayed',
  );
  const mostlyRuns = Array.from({ length: 5 }, (_, i) => ({ seq: i + 1, status: 'started' }));
  trimRuns(mostlyRuns as any, 3);
  assert.deepEqual(
    mostlyRuns.map((r) => r.seq),
    [3, 4, 5],
    'with no skips left, the oldest run goes',
  );
  const fine = [{ seq: 1, status: 'skipped' }];
  trimRuns(fine as any, 5);
  assert.equal(fine.length, 1);
});
