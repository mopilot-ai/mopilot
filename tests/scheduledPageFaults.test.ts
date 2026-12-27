// The Scheduled page when something goes wrong or is pressed twice: a list or history that can't be read says so and offers Retry, and Run now starts one run.
import { test } from 'node:test';
import { assert, fx, h, act, calls, ScheduledNav, task, both, render, click, byText, flush, dialog } from './support/scheduled-page.ts';

test('a task list that could not be read says why and loads on Retry, instead of loading forever', async () => {
  const refused = Promise.reject(new Error('disk gone'));
  refused.catch(() => {});
  fx.listGate = refused as Promise<void>;
  const v = await render(h(ScheduledNav));
  await flush();
  assert.match(v.host.querySelector('[role=alert]')!.textContent!, /Couldn’t load: .*disk gone/);
  assert.doesNotMatch(v.host.textContent!, /Loading…|No scheduled tasks/);
  fx.listGate = null;
  fx.list = [task('a', { name: 'Alpha' })];
  await click(byText(v.host, 'Retry'));
  await flush();
  assert.equal(v.host.querySelector('[role=alert]'), null);
  assert.match(v.host.textContent!, /Alpha/);
  await v.unmount();
});

test('a run history that could not be read is not shown as empty, and Retry reads it', async () => {
  fx.list = [task('a', { name: 'Alpha' })];
  fx.runsFail = true;
  const v = await render(both());
  await flush();
  await click(byText(v.host, 'Alpha', '.sched-row'));
  await flush();
  assert.match(v.host.textContent!, /Couldn’t read the runs: no ledger/);
  assert.doesNotMatch(v.host.textContent!, /No runs yet/);
  fx.runsFail = false;
  await click(byText(v.host.querySelector('.task-detail')!, 'Retry'));
  await flush();
  assert.match(v.host.textContent!, /No runs yet/);
  await v.unmount();
});

test('Run now takes one press at a time until the run has started, by mouse or keyboard', async () => {
  fx.list = [task('a', { name: 'Alpha' })];
  let started!: (id: string) => void;
  const run = fx.runResult;
  fx.runResult = new Promise<string>((r) => (started = r)) as unknown as string;
  const v = await render(both());
  await flush();
  await click(byText(v.host, 'Alpha', '.sched-row'));
  const button = () => v.host.querySelector('.task-actions button') as HTMLButtonElement;
  calls.length = 0;
  for (const detail of [1, 0, 0, 1])
    await act(async () => void button().dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail })));
  assert.equal(calls.filter((c) => c[0] === 'run').length, 1);
  assert.equal(button().disabled, true);
  assert.match(button().textContent!, /Starting…/);
  await act(async () => started('chat-1'));
  await flush();
  assert.equal(button().disabled, false);
  fx.runResult = run;
  await v.unmount();
});

test('tasks that can’t be read are said, not shown as none', async () => {
  fx.list = [];
  fx.listErrors = ["Couldn't read the scheduled tasks in /t: EACCES"];
  const v = await render(h(ScheduledNav));
  await flush();
  assert.match(v.host.querySelector('[role=alert]')!.textContent!, /EACCES/);
  assert.doesNotMatch(v.host.textContent!, /No scheduled tasks/);
  fx.listErrors = [];
  await click(byText(v.host, 'Retry'));
  await flush();
  assert.match(v.host.textContent!, /No scheduled tasks/);
  await v.unmount();
});

test('a folder without Git can’t have a new worktree, and the switch says why', async () => {
  fx.list = [];
  const v = await render(both());
  await flush();
  await act(async () => window.dispatchEvent(new window.CustomEvent('new-scheduled-task', { detail: { cwd: '/plain/notes' } })));
  await flush();
  const d = dialog(v.host)!;
  await click(byText(d, 'Advanced'));
  const toggle = d.querySelector('[aria-label="Run in a new worktree"]') as HTMLButtonElement;
  assert.equal(toggle.disabled, true);
  assert.equal(toggle.getAttribute('aria-checked'), 'false');
  assert.match(d.textContent!, /Needs a Git repository\./);
  await v.unmount();
});
