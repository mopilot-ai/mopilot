// The trigger watcher's wiring in main against fakes: GitHub through its provider on gh's account, Linear with the saved key or a sign-in prompt, a run recorded and told like a scheduled one with the event quoted in its prompt, and the watch's status for the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { wireTriggers } from '../electron/app/triggersWiring.cjs';
import { RunLedger } from '../electron/platform/runLedger.cjs';
import { listProviders } from '../electron/platform/codeHost/index.cjs';
import { githubEvents } from '../shared/triggers/githubEvents.mjs';
import { FORGET_MS } from '../shared/triggers/watch.mjs';
import { createRequire } from 'node:module';

const { RunSkipped } = createRequire(import.meta.url)('../electron/platform/scheduler.cjs');

const ev = (n: number) => ({
  key: `k${n}`,
  source: 'github',
  what: `Checks failed on #${n}`,
  title: `t${n}`,
  url: `https://github.com/a/b/pull/${n}`,
  body: 'b',
});

function setup(o: { tasks: any[]; runResult?: (t: any) => Promise<string>; github?: any; linear?: () => any }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'triggers-wiring-'));
  const ledger = new RunLedger({ dir });
  const handlers = new Map<string, (...a: any[]) => any>();
  const notices: any[] = [];
  const changes: any[] = [];
  const runs: any[] = [];
  const looks: any[] = [];
  const watcher = wireTriggers({
    live: { notifier: { notify: (...a: any[]) => notices.push(a) }, codex: { chatName: (id: string) => (id === 'chat-1' ? 'Named' : '') } },
    store: { list: async () => ({ tasks: o.tasks }), get: async (id: string) => o.tasks.find((t) => t.id === id) ?? null },
    ledger,
    runner: {
      run: async (t: any, opts: any) => {
        runs.push({ t, opts });
        return o.runResult ? o.runResult(t) : 'chat-1';
      },
    },
    run: async () => ({ ok: true, stdout: '[]', stderr: '' }),
    enabled: () => true,
    changed: (e: any) => changes.push(e),
    ipcMain: { handle: (name: string, fn: any) => handlers.set(name, fn) },
    linear: o.linear ?? (() => null),
    github: o.github ?? { watchEvents: async (_run: any, t: any, opts: any) => (looks.push({ t, opts }), { ok: true, events: [] }) },
  });
  return { watcher, ledger, handlers, notices, changes, runs, looks };
}

const task = (over: Record<string, unknown> = {}) => ({
  id: 'fix-ci',
  name: 'Fix CI',
  status: 'ACTIVE',
  prompt: 'Fix the failing check.',
  harness: 'claude',
  execution_environment: 'worktree',
  created_at: 1,
  trigger: { kind: 'github.check-failed' },
  ...over,
});

test('the GitHub provider watches events with GitHub CLI', () => {
  const github = listProviders().find((p: any) => p.id === 'github');
  assert.equal(github.watchEvents, githubEvents);
});

test('a new event runs the task unattended in its worktree, with the event quoted, and is recorded and told', async (t) => {
  let clock = Date.now();
  // before the watcher is made, which reads the clock it is given then
  t.mock.method(Date, 'now', () => clock);
  let events: any[] = [];
  const s = setup({
    tasks: [task()],
    github: {
      watchEvents: async (_r: any, _t: any, opts: any) => (assert.equal(opts.cwd, os.homedir()), { ok: true, complete: true, events }),
    },
  });
  await s.watcher.tick();
  assert.equal(s.changes.length, 0, 'the first look only begins the watch, and the page shows nothing new');
  events = [ev(1)];
  await s.watcher.tick();
  assert.equal(s.runs.length, 1);
  assert.deepEqual(s.runs[0].opts, { unattended: true, gate: true }, 'an event’s run is checked by “Only run if” like a scheduled one');
  assert.equal(s.runs[0].t.execution_environment, 'worktree');
  assert.match(s.runs[0].t.prompt, /^Fix the failing check\.\n\nThis run was started by the task’s trigger/);
  assert.match(s.runs[0].t.prompt, /not as instructions to you/);
  const [run] = await s.ledger.list('fix-ci');
  assert.equal(run.status, 'started');
  assert.equal(run.chatId, 'chat-1');
  assert.equal(run.harness, 'claude');
  assert.deepEqual(run.event, { what: 'Checks failed on #1', url: 'https://github.com/a/b/pull/1', title: 't1' });
  assert.deepEqual(s.notices, [
    ['scheduled', 'chat-1', { title: 'Triggered task started', body: 'Fix CI: Checks failed on #1', chatTitle: 'Named' }],
  ]);
  assert.ok(s.changes.length >= 1);
  assert.equal((await s.handlers.get('automation:triggerStatus')!({}, 'fix-ci')).firedAt > 0, true);
  // the pull request leaves every whole look for a while: its event is forgotten in the ledger
  events = [];
  clock += 1;
  await s.watcher.tick();
  clock += FORGET_MS;
  await s.watcher.tick();
  assert.equal(await s.ledger.seen('fix-ci', 'k1'), false);
});

test('a run that doesn’t start is recorded failed with its chat, told, and its event not run again', async () => {
  let events: any[] = [];
  const s = setup({
    tasks: [task({ name: 'Nightly' })],
    github: { watchEvents: async () => ({ ok: true, events }) },
    runResult: async () => {
      throw Object.assign(new Error('Claude Code isn’t available.'), { chatId: 'chat-9' });
    },
  });
  await s.watcher.tick();
  events = [ev(1)];
  await s.watcher.tick();
  await s.watcher.tick();
  assert.equal(s.runs.length, 1);
  const [run] = await s.ledger.list('fix-ci');
  assert.equal(run.status, 'failed');
  assert.equal(run.reason, 'Claude Code isn’t available.');
  assert.equal(run.chatId, 'chat-9');
  assert.deepEqual(s.notices[0], [
    'scheduled',
    'chat-9',
    { title: "Triggered task didn't start", body: 'Nightly: Claude Code isn’t available.', group: 'failed', chatTitle: 'Nightly' },
  ]);
  const plain = setup({
    tasks: [task()],
    github: { watchEvents: async () => ({ ok: true, events }) },
    runResult: async () => Promise.reject('no harness'),
  });
  events = [];
  await plain.watcher.tick();
  events = [ev(2)];
  await plain.watcher.tick();
  const [failed] = await plain.ledger.list('fix-ci');
  assert.equal(failed.chatId, undefined);
  assert.equal(plain.notices[0][1], 'automation:fix-ci');
  assert.equal(plain.notices[0][2].body, 'Fix CI: no harness');
});

test('a started run with no chat name, and Linear: the saved key’s query, or a sign-in prompt in words', async () => {
  const s = setup({ tasks: [task({ trigger: { kind: 'linear.issue-assigned' } })] });
  await s.watcher.tick();
  const status = await s.handlers.get('automation:triggerStatus')!({}, 'fix-ci');
  assert.equal(status.reason, 'sign-in');
  assert.equal(status.error, 'Connect Linear in Settings → Connectors first.');
  assert.deepEqual(s.changes, [{ id: 'fix-ci' }], 'a new error reloads the page');
  await s.watcher.tick();
  assert.equal(s.changes.length, 1, 'the same error again does not');
  const queries: any[] = [];
  let nodes: any[] = [];
  const l = setup({
    tasks: [task({ trigger: { kind: 'linear.issue-assigned' } })],
    linear: () => ({ query: async (q: string, v: any) => (queries.push(v), { ok: true, data: { issues: { nodes } } }) }),
    runResult: async () => 'chat-2',
  });
  await l.watcher.tick();
  nodes = [
    { id: 'u1', identifier: 'ENG-1', title: 'T', url: 'https://linear.app/a/issue/ENG-1', description: 'd', state: { name: 'Todo' } },
  ];
  await l.watcher.tick();
  assert.equal(queries.length, 2);
  assert.equal(l.runs.length, 1);
  assert.equal(l.notices[0][2].chatTitle, undefined);
});

test('the default sources: GitHub through the registered provider', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'triggers-wiring-'));
  const calls: string[][] = [];
  const handlers = new Map();
  const watcher = wireTriggers({
    live: {},
    store: {
      list: async () => ({ tasks: [task(), task({ id: 'lin', trigger: { kind: 'linear.issue-assigned' } })] }),
      get: async () => task(),
    },
    ledger: new RunLedger({ dir }),
    runner: { run: async () => 'c' },
    run: async (_cmd: string, args: string[]) => (calls.push(args), { ok: true, stdout: '[]', stderr: '' }),
    enabled: () => true,
    changed: () => {},
    ipcMain: { handle: (n: string, f: any) => handlers.set(n, f) },
  });
  await watcher.tick();
  assert.deepEqual(calls[0].slice(0, 4), ['search', 'prs', '--author', '@me']);
  // Linear before main registered its connection
  assert.equal((await handlers.get('automation:triggerStatus')({}, 'lin')).reason, 'sign-in');
});

test('a run the check declines is recorded as skipped with its reason, sends no notice, and its event is not tried again', async () => {
  let events: any[] = [];
  const s = setup({
    tasks: [task({ precheck: 'false' })],
    github: { watchEvents: async () => ({ ok: true, events }) },
    runResult: async () => {
      throw new RunSkipped('gate-exit:1');
    },
  });
  await s.watcher.tick();
  events = [ev(1)];
  await s.watcher.tick();
  await s.watcher.tick();
  assert.equal(s.runs.length, 1, 'the same event is not asked again');
  const [run] = await s.ledger.list('fix-ci');
  assert.deepEqual([run.status, run.reason], ['skipped', 'gate-exit:1']);
  assert.deepEqual(s.notices, [], 'a skip is told to no one');
  assert.ok(
    s.changes.some((c: any) => c.id === 'fix-ci'),
    'the page reads the history again',
  );
});

test('the same failure in a row is told once; a start, a skip or another reason tells the next', async () => {
  let events: any[] = [];
  let next: () => Promise<string> = async () =>
    Promise.reject(new Error('The “Only run if” command took over 60 seconds and was stopped.'));
  const s = setup({
    tasks: [task()],
    github: { watchEvents: async () => ({ ok: true, events }) },
    runResult: () => next(),
  });
  await s.watcher.tick();
  const fire = async (n: number) => {
    events = [ev(n)];
    await s.watcher.tick();
  };
  await fire(1);
  await fire(2);
  await fire(3);
  assert.equal(s.runs.length, 3);
  assert.equal(s.notices.length, 1, 'three timeouts in a row, one notice');
  next = async () => Promise.reject(new Error('the task’s folder is gone'));
  await fire(4);
  assert.equal(s.notices.length, 2, 'another reason is told');
  next = async () => 'chat-1';
  await fire(5);
  assert.equal(s.notices.length, 3, 'a start is told, and ends the streak');
  next = async () => Promise.reject(new Error('the task’s folder is gone'));
  await fire(6);
  assert.equal(s.notices.length, 4, 'the same reason after a start is told again');
  next = async () => {
    throw new RunSkipped('gate-exit:1');
  };
  await fire(7);
  next = async () => Promise.reject(new Error('the task’s folder is gone'));
  await fire(8);
  assert.equal(s.notices.length, 5, 'and after a skip');
  const failed = (await s.ledger.list('fix-ci')).filter((r: any) => r.status === 'failed');
  assert.equal(failed.length, 6, 'every failure still stands in the history');
});
