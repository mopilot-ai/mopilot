// Scheduled: "Only run if" in the task dialog (src/components/pages/scheduled/GateField.tsx) and the task's history (TaskDetail): the command and its output switch are saved with the task, Test shows the exit code and output and drops a result that is no longer about the command, the field is not offered for an event-only task or a machine that does not hold the task, and the history says how many runs were skipped since the last real one.
import { test } from 'node:test';
import {
  assert,
  fx,
  act,
  calls,
  store,
  both,
  dialog,
  pick,
  savedTask,
  render,
  click,
  byText,
  maybeText,
  flush,
  task,
  type,
} from './support/scheduled-page.ts';

async function editTask(t: any) {
  fx.list = [t];
  const v = await render(both());
  await flush();
  await click(byText(v.host, t.name, '.sched-row'));
  await click(v.host.querySelector('[aria-label="Task actions"]'));
  await click(byText(v.host, 'Edit', '[role=menuitem]'));
  return v;
}
const field = (d: HTMLElement) => d.querySelector('[aria-label="Only run if"]') as HTMLInputElement;
const result = (d: HTMLElement) => d.querySelector('[data-testid="sched-gate-result"]');
const verdict = (d: HTMLElement) => result(d)?.querySelector('strong')?.textContent ?? '';
const output = (d: HTMLElement) => result(d)?.querySelector('pre')?.textContent ?? '';

test('the command and its output switch are saved with the task; an empty command saves none', async () => {
  fx.machines = [];
  const v = await editTask(task('g1'));
  const d = dialog(v.host)!;
  assert.equal(field(d).value, '');
  assert.ok(maybeText(d, 'Skips the run, and spends no tokens, when it exits non-zero.', '.sched-where-note'));
  assert.equal(d.querySelector('[aria-label="Add its output to the prompt"]'), null, 'nothing to add before there is a command');
  await type(field(d), '  git diff --quiet  ');
  await click(d.querySelector('[aria-label="Add its output to the prompt"]'));
  await click(byText(d, 'Save'));
  assert.equal(savedTask().precheck, 'git diff --quiet');
  assert.equal(savedTask().precheck_output, true);
  await v.unmount();

  const w = await editTask(task('g2', { precheck: 'test -f x', precheck_output: true }));
  const e = dialog(w.host)!;
  assert.equal(field(e).value, 'test -f x');
  assert.equal(e.querySelector('[aria-label="Add its output to the prompt"]')!.getAttribute('aria-checked'), 'true');
  await type(field(e), '   ');
  await click(byText(e, 'Save'));
  assert.equal(savedTask().precheck, undefined);
  assert.equal(savedTask().precheck_output, undefined);
  await w.unmount();
});

test('Test stands beside the command and shows one line, then the output; changing the command drops the result; a late answer is ignored', async () => {
  fx.machines = [];
  fx.gateResult = { kind: 'skip', exitCode: 3, output: 'nothing to do' };
  const v = await editTask(task('g3', { precheck: 'exit 3' }));
  const d = dialog(v.host)!;
  const row = field(d).closest('.sched-field')!;
  assert.ok(byText(row as HTMLElement, 'Test'), 'Test is in the command’s own row, not a row of its own');
  assert.equal(result(d), null, 'no empty room for a result before there is one');
  await click(byText(d, 'Test'));
  assert.deepEqual(calls.filter((c) => c[0] === 'testGate').at(-1), ['testGate', 'exit 3', '/w/proj']);
  assert.equal(verdict(d), 'Exit 3: the run would be skipped');
  assert.equal(output(d), 'nothing to do');
  await type(field(d), 'exit 0');
  assert.equal(result(d), null);

  fx.gateResult = { kind: 'pass', exitCode: 0, output: '' };
  await click(byText(d, 'Test'));
  assert.equal(verdict(d), 'Exit 0: the task would run');
  assert.equal(output(d), 'No output');

  fx.gateResult = { kind: 'timeout', exitCode: null, output: '' };
  await click(byText(d, 'Test'));
  assert.equal(verdict(d), 'Stopped after 60 seconds');
  fx.gateResult = { kind: 'error', exitCode: null, output: '', message: 'the task’s folder is gone' };
  await click(byText(d, 'Test'));
  assert.equal(verdict(d), 'Couldn’t run: the task’s folder is gone');
  fx.gateResult = { kind: 'error', exitCode: null, output: '' };
  await click(byText(d, 'Test'));
  assert.equal(verdict(d), 'Couldn’t run: it did not start');
  fx.gateResult = new Error('Enter a command to test.');
  await click(byText(d, 'Test'));
  assert.equal(verdict(d), 'Enter a command to test.');

  // a result that arrives after the command changed is not about what is on screen
  let release: (r: any) => void = () => undefined;
  fx.gateResult = () => new Promise((r) => (release = r));
  await click(byText(d, 'Test'));
  assert.equal(verdict(d), 'Testing…');
  assert.equal(output(d), '');
  assert.equal((byText(d, 'Test') as HTMLButtonElement).disabled, true);
  await type(field(d), 'exit 9');
  await act(async () => release({ kind: 'skip', exitCode: 1, output: 'old' }));
  assert.equal(result(d), null);
  assert.equal((byText(d, 'Test') as HTMLButtonElement).disabled, false);
  fx.gateResult = { kind: 'pass', exitCode: 0, output: '' };
  await v.unmount();
});

test('a command that is too long is said so and cannot be tested', async () => {
  fx.machines = [];
  const v = await editTask(task('g4'));
  const d = dialog(v.host)!;
  await type(field(d), 'x'.repeat(2001));
  assert.ok(maybeText(d, 'The “Only run if” command is too long (at most 2000 characters).', '.sched-where-note'));
  await v.unmount();
});

const box = (o: any = {}) => ({
  id: 'box',
  name: 'build-box',
  status: 'online',
  note: '',
  agents: [{ id: 'claude', label: 'Claude Code', state: 'ready', reason: '' }],
  ...o,
});
/** the one line under the command field */
const reason = (d: HTMLElement) => field(d).closest('.sched-field')!.nextElementSibling!.textContent;

test('a saved command stays, disabled with the reason, where it can’t be used: a machine that can’t check; never dropped; an event-only task has the field too', async () => {
  fx.machines = [box()];
  store.setState({ prefs: { hostFolders: {} } });
  const v = await editTask(task('g5', { harness: 'claude', precheck: 'true' }));
  const d = dialog(v.host)!;
  assert.equal(field(d).readOnly, false);
  const card = (e: HTMLElement) => e.closest('.sched-card');
  assert.notEqual(card(field(d)), card(byText(d, 'Repeat', '.sched-field span') as HTMLElement), 'a card of its own');
  // a run an event starts is checked too: the field stays, on and testable, for an event-only task
  await pick(d, 'Starts', 'On an event');
  assert.equal(field(d).value, 'true', 'the command is kept');
  assert.equal(field(d).readOnly, false);
  assert.equal((byText(d, 'Test') as HTMLButtonElement).disabled, false);
  assert.doesNotMatch(d.textContent!, /not checked/);
  await pick(d, 'Starts', 'On a schedule and on an event');
  assert.equal(field(d).readOnly, false);
  await pick(d, 'Runs on', 'build-box');
  assert.equal(field(d).readOnly, true, 'a machine whose Host does not say it knows the check');
  assert.equal(field(d).value, 'true');
  assert.equal(reason(d), 'Not available on this machine yet.');
  await v.unmount();

  // no command on an event-only task: the field is offered, empty
  const e = await editTask(task('g5b', { harness: 'claude', starts: 'event' }));
  await pick(dialog(e.host)!, 'Starts', 'On an event');
  assert.equal(field(dialog(e.host)!).value, '');
  await e.unmount();
});

test('a machine that says it knows the check takes the command, and Test runs there in its folder', async () => {
  fx.machines = [box({ scheduleGate: true })];
  fx.gateResult = { kind: 'pass', exitCode: 0, output: 'ready' };
  const held = await editTask(task('g6', { harness: 'claude', host_id: 'box', fired_by: 'machine', cwds: ['/srv/app'], precheck: 'true' }));
  const d = dialog(held.host)!;
  assert.equal(field(d).readOnly, false);
  await click(byText(d, 'Test'));
  assert.deepEqual(calls.filter((c) => c[0] === 'testGate').at(-1), ['testGate', 'true', '/srv/app', 'box']);
  assert.equal(output(d), 'ready');
  await click(byText(d, 'Save'));
  assert.equal(savedTask().precheck, 'true');
  assert.equal(savedTask().precheck_confirmed, true, 'saving here is the person’s word for the command');
  await held.unmount();

  // a task that is not on a machine yet: switching to one that knows the check keeps the field, and Test waits for a folder
  store.setState({ prefs: { hostFolders: {} } });
  const w = await editTask(task('g6b', { harness: 'claude', precheck: 'true' }));
  const e = dialog(w.host)!;
  await pick(e, 'Runs on', 'build-box');
  assert.equal(field(e).disabled, false);
  assert.equal((byText(e, 'Test') as HTMLButtonElement).disabled, true, 'no folder on the machine yet');
  await w.unmount();
});

test('a command changed outside MoPilot says so and runs only after the task is saved here', async () => {
  fx.machines = [];
  const v = await editTask(task('g7', { precheck: 'rm -rf x', precheck_trusted: false }));
  const d = dialog(v.host)!;
  assert.equal(reason(d), 'Changed outside MoPilot. It runs after you save.');
  await type(field(d), 'ls');
  assert.equal(reason(d), 'Skips the run, and spends no tokens, when it exits non-zero.', 'a command typed here is the person’s own');
  await v.unmount();
});

test('the history folds the skipped runs, and says when the last one started only when no row does, for a task with a command', async () => {
  // main's answer: the check's skips in a row are one row with the count, the last exit code and when the last run that started was
  fx.runs.h1 = [
    {
      taskId: 'h1',
      scheduledFor: 30_000,
      status: 'skipped',
      reason: '“Only run if” exited 1',
      gate: true,
      count: 2,
      lastStartedAt: 10_000,
    },
    { taskId: 'h1', scheduledFor: 10_000, status: 'started', count: 1 },
  ];
  fx.list = [task('h1', { precheck: 'false' })];
  const v = await render(both());
  await flush();
  await click(byText(v.host, 'Task h1', '.sched-row'));
  await flush();
  assert.equal(v.host.querySelector('[data-testid="sched-skipped-note"]'), null, 'the second row is the run that started');
  assert.ok(maybeText(v.host, 'Skipped 2 times', '.sched-run-status'));
  assert.ok(maybeText(v.host, '“Only run if” exited 1', '.sched-run-detail'));
  await v.unmount();

  // ten rows of skips and failures push it off the page
  const odd = (n: number) =>
    n % 2
      ? { taskId: 'h1', scheduledFor: 90_000 - n, status: 'failed', reason: `reason ${n}`, count: 1 }
      : { taskId: 'h1', scheduledFor: 90_000 - n, status: 'skipped', reason: '“Only run if” exited 1', gate: true, count: 1 };
  fx.runs.h1 = [
    { ...odd(0), lastStartedAt: 10_000 },
    ...Array.from({ length: 9 }, (_, i) => odd(i + 1)),
    { taskId: 'h1', scheduledFor: 10_000, status: 'started', count: 1 },
  ];
  const far = await render(both());
  await flush();
  await click(byText(far.host, 'Task h1', '.sched-row'));
  await flush();
  assert.equal(far.host.querySelector('[data-testid="sched-skipped-note"]')!.textContent, 'Last run started t10 ago');
  await far.unmount();

  fx.list = [task('h2')];
  fx.runs.h2 = [
    { taskId: 'h2', scheduledFor: 30_000, status: 'skipped', reason: '“Only run if” exited 1', gate: true, count: 1, lastStartedAt: null },
  ];
  const w = await render(both());
  await flush();
  await click(byText(w.host, 'Task h2', '.sched-row'));
  await flush();
  assert.equal(w.host.querySelector('[data-testid="sched-skipped-note"]'), null);
  await w.unmount();
  fx.runs = {};
});

test('a task with a command but no folder is tested with no folder (main runs it in the home folder, as a run does), and saving a task that left the native apps says so once', async () => {
  fx.machines = [];
  const v = await editTask(task('g9', { cwds: [], precheck: 'true' }));
  const d = dialog(v.host)!;
  await click(byText(d, 'Test'));
  assert.deepEqual(calls.filter((c) => c[0] === 'testGate').at(-1), ['testGate', 'true', '']);
  fx.saveExtra = { left_apps: ['codex-app', 'claude-desktop'] };
  await click(byText(d, 'Save'));
  await flush();
  assert.deepEqual(calls.filter((c) => c[0] === 'toast').at(-1), [
    'toast',
    'Saved. Only MoPilot runs this task now, not the Codex app or Claude Desktop.',
  ]);
  await v.unmount();
  fx.saveExtra = {};
  const w = await editTask(task('g10', { precheck: 'true' }));
  await click(byText(dialog(w.host)!, 'Save'));
  await flush();
  assert.deepEqual(calls.filter((c) => c[0] === 'toast').at(-1), ['toast', 'Scheduled task saved']);
  await w.unmount();
});
