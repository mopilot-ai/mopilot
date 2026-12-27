// The checks of "Only run if" commands beside each other, on this Mac's scheduler and on a Host: a hung command holds up no other task nor the clock, and a task is never started twice.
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
const { Scheduler } = require('../electron/platform/scheduler.cjs');
const { RRule } = require('rrule');
const { scheduleRules } = require('../shared/schedule.mjs');
const _hostMethod = (deps?: any) => (scheduleGateMethod as any)(deps) as { handlers: Record<string, (p: any) => Promise<any>> };
const rules = scheduleRules(RRule);
const T0 = Date.UTC(2026, 10, 4, 9, 0, 30);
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

function clock(tasks: any[], run: (a: any) => Promise<string>) {
  const claimed: any[] = [];
  const updated: any[] = [];
  const skipped: any[] = [];
  const s = new Scheduler({
    enabled: () => true,
    list: async () => tasks,
    validate: async (x: any) => x,
    run,
    sessions: { all: () => [], has: () => false, get: () => ({}) },
    ledger: {
      baseline: async () => 0,
      latest: async (id: string) => Math.max(0, ...claimed.filter((c) => c[0] === id).map((c) => c[1])),
      lastRun: async () => null,
      claim: async (...c: any[]) => (claimed.push(c), c[2]),
      update: async (...u: any[]) => void updated.push(u),
      release: async () => undefined,
    },
    skipped: (...c: any[]) => void skipped.push(c),
    notify: () => undefined,
    now: () => Date.UTC(2026, 10, 4, 9, 0, 30),
    tickMs: 0,
    log: () => undefined,
  });
  return { s, claimed, updated, skipped };
}
const due = (id: string, extra: any = {}) => ({
  id,
  status: 'ACTIVE',
  rrule: 'FREQ=MINUTELY;INTERVAL=1',
  created_at: 0,
  schedule_from: 0,
  harness: 'codex',
  ...extra,
});

test('the checks of two tasks due together do not hold each other up; a check that hangs holds up no other task and not the clock', async () => {
  const gates = new Map<string, (v: string) => void>();
  const started: string[] = [];
  const w = clock([due('a', { precheck: 'x' }), due('b', { precheck: 'y' }), due('c')], (t: any) =>
    t.precheck
      ? new Promise<string>((resolve) => gates.set(t.id, (chat) => (started.push(t.id), resolve(chat))))
      : Promise.resolve((started.push(t.id), `chat-${t.id}`)),
  );
  let ticked = false;
  const ticking = w.s.tick().then(() => (ticked = true));
  // a plain task starts while both commands are still deciding; both commands run at once
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(started, ['c']);
  assert.deepEqual([...gates.keys()].sort(), ['a', 'b']);
  assert.equal(ticked, false, 'the tick resolves when what it left deciding has');
  // one finishes first: it starts without waiting for the other
  gates.get('b')!('chat-b');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(started, ['c', 'b']);
  gates.get('a')!('chat-a');
  await ticking;
  assert.deepEqual(started, ['c', 'b', 'a']);
  assert.deepEqual(w.updated.map((u) => [u[0], u[2].status]).sort(), [
    ['a', 'started'],
    ['b', 'started'],
    ['c', 'started'],
  ]);
});

test('a hung command never delays the next check; a later time of the same task is skipped, never started beside it, and its failure is told', async () => {
  let release: (c: string) => void = () => undefined;
  let runs = 0;
  const notices: any[] = [];
  const w = clock([due('a', { precheck: 'x' })], () => {
    runs += 1;
    return new Promise<string>((resolve, reject) => {
      release = (c) => (c === 'fail' ? reject(new Error('the command took over 60 seconds')) : resolve(c));
    });
  });
  w.s.notify = (...n: any[]) => void notices.push(n);
  const first = w.s.tick();
  await new Promise((r) => setTimeout(r, 20));
  // the clock moves on a minute while the command hangs: this check returns at once, and does not start a second run
  w.s.skew += 60_000;
  const second = await Promise.race([w.s.check().then(() => 'done'), new Promise((r) => setTimeout(() => r('held up'), 400))]);
  assert.equal(second, 'done', 'the check does not wait for the command');
  assert.equal(runs, 1, 'a task is never started twice');
  assert.deepEqual(
    w.skipped.map((x) => x[2]),
    ['previous-running'],
  );
  release('fail');
  await first;
  assert.deepEqual(
    w.updated.filter((u) => u[2].status === 'failed').map((u) => u[2].reason),
    ['the command took over 60 seconds'],
  );
  assert.equal(notices.length, 1, 'a failed command is told, not hidden');
  assert.equal(notices[0][2].error, 'the command took over 60 seconds');
});

test('a gated run that fails because of something else is logged and told; a plain run still throws to the check', async () => {
  const logs: string[] = [];
  const w = clock([due('a', { precheck: 'x' })], async () => {
    throw new Error('boom');
  });
  (w.s as any).log = (m: string) => logs.push(m);
  await w.s.tick();
  assert.deepEqual(
    w.updated.map((u) => u[2].status),
    ['failed'],
  );
  const plain = clock([due('p')], async () => {
    throw new Error('plain boom');
  });
  const lines: string[] = [];
  (plain.s as any).log = (m: string) => lines.push(m);
  await plain.s.tick();
  assert.match(lines[0], /plain boom/);
  // a ledger write that fails in a gated run is logged, not thrown out of the tick
  const bad = clock([due('g', { precheck: 'x' })], async () => 'chat');
  (bad.s.ledger as any).update = async () => {
    throw new Error('disk full');
  };
  const l2: string[] = [];
  (bad.s as any).log = (m: string) => l2.push(m);
  await bad.s.tick();
  assert.match(l2.join(), /disk full/);
  // a failure that is no Error is told as it is
  const odd = clock([due('g', { precheck: 'x' })], async () => 'chat');
  (odd.s.ledger as any).update = async () => {
    throw 'no space';
  };
  const l3: string[] = [];
  (odd.s as any).log = (m: string) => l3.push(m);
  await odd.s.tick();
  assert.match(l3.join(), /did not start: no space/);
});

test('a Host checks tasks with a command beside each other, never starts a task twice, and a hung command holds up no other task nor the next tick', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'host-conc-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const releases = new Map<string, (r: any) => void>();
  const started: string[] = [];
  let now = T0;
  const s = createHostSchedules({
    file: path.join(dir, 'schedules.json'),
    rules,
    start: async (p: any) => void started.push(p.task.id),
    ready: async () => ({ ok: true }),
    mintChatId: (h: string) => `acp:${h}:${started.length}`,
    now: () => now,
    report: () => undefined,
    gate: (_c: string, _cwd: string, o: any) => new Promise((resolve) => releases.set(o.env.MOPILOT_SCHEDULED_TASK, resolve)),
  });
  const wire = (id: string, gate?: string) =>
    wireTaskOf({ ...wireBase(), id, harness: 'kimi', rrule: 'FREQ=MINUTELY;INTERVAL=1', ...(gate ? { gate } : {}) });
  s.sync([wire('a', 'x'), wire('b', 'y'), wire('c')]);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(started, ['c'], 'the plain task starts while both commands decide');
  assert.deepEqual([...releases.keys()].sort(), ['a', 'b'], 'both commands run at once');
  // a minute later the commands still hang: the tick returns at once, and no task is started beside its own check
  now += 60_000;
  void s.tick();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(releases.size, 2, 'still one check per task');
  assert.deepEqual(started.slice(1), ['c'], 'the plain task starts at its next time; the others wait for their command');
  releases.get('b')!({ kind: 'pass', exitCode: 0, output: '' });
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(started.includes('b'));
  releases.get('a')!({ kind: 'skip', exitCode: 1, output: '' });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(started.includes('a'), false);
  assert.ok(s.runs(0).runs.some((r: any) => r.taskId === 'a' && r.reason === 'gate-exit:1'));
  // a check that throws is reported and stops no other task's
  const reports: string[] = [];
  const bad = createHostSchedules({
    file: path.join(dir, 'bad.json'),
    rules,
    start: async () => undefined,
    ready: async () => {
      throw new Error('probe failed');
    },
    now: () => T0,
    report: (m: string) => void reports.push(m),
    gate: async () => ({ kind: 'pass', exitCode: 0, output: '' }),
  });
  bad.sync([wire('z', 'x'), wire('y')]);
  await bad.tick();
  assert.equal(reports.length >= 2, true);
  assert.match(reports[0], /probe failed/);
});

test('a Host whose task was changed while its command ran gives the time back, and a check that fails with no Error is reported as it is', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'host-change-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let release: (r: any) => void = () => undefined;
  const started: string[] = [];
  const reports: string[] = [];
  const s = createHostSchedules({
    file: path.join(dir, 'schedules.json'),
    rules,
    start: async (p: any) => void started.push(p.task.id),
    ready: async () => ({ ok: true }),
    mintChatId: (h: string) => `acp:${h}:1`,
    now: () => T0,
    report: (m: string) => void reports.push(m),
    gate: () => new Promise((resolve) => (release = resolve)),
  });
  const wire = (gate: string, prompt = 'p') =>
    wireTaskOf({ ...wireBase(), id: 'a', harness: 'kimi', rrule: 'FREQ=MINUTELY;INTERVAL=1', gate, prompt });
  s.sync([wire('x')]);
  await new Promise((r) => setTimeout(r, 20));
  // the app sent a revised task while the command ran: the old one does not start, and the new one gets this time
  s.sync([wire('x', 'revised')]);
  release({ kind: 'pass', exitCode: 0, output: '' });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(started, [], 'the old task did not start');
  const second = createHostSchedules({
    file: path.join(dir, 'second.json'),
    rules,
    start: async () => undefined,
    ready: async () => {
      throw 'probe gone';
    },
    now: () => T0,
    report: (m: string) => void reports.push(m),
    gate: async () => ({ kind: 'pass', exitCode: 0, output: '' }),
  });
  second.sync([wire('x')]);
  await second.tick();
  assert.ok(reports.some((r) => /probe gone/.test(r)));
});
