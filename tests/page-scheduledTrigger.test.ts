// The Scheduled page's triggers: picking what starts a task (a schedule, an event, or both) and which event, saving only what that event takes, and the task page's trigger, its last look, last run and errors in words.
import { test } from 'node:test';
import {
  assert,
  fx,
  calls,
  task,
  both,
  navNames,
  dialog,
  pick,
  sel,
  savedTask,
  render,
  click,
  byText,
  type,
  flush,
  changed,
} from './support/scheduled-page.ts';

const editTask = async (host: HTMLElement, name: string) => {
  await click(byText(host, name, '.sched-row'));
  await click(host.querySelector('[aria-label="Task actions"]'));
  await click(byText(host, 'Edit', '[role=menuitem]'));
  return dialog(host)!;
};
const input = (d: HTMLElement, label: string) => d.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;

test('a new task can start on an event: it saves the trigger, no schedule, and only the fields its event takes', async () => {
  fx.list = [];
  const v = await render(both());
  await flush();
  await click(byText(v.host, 'Email monitor', '.sched-template'));
  const d = dialog(v.host)!;
  assert.equal(sel(d, 'Starts'), 'On a schedule');
  assert.equal(d.querySelector('[aria-label="Event"]'), null);
  await pick(d, 'Starts', 'On an event');
  assert.equal(d.querySelector('[aria-label="Repeat schedule"]'), null, 'a task only an event starts has no schedule');
  assert.equal(sel(d, 'Event'), 'A check fails on my pull request');
  assert.equal(input(d, 'Repository').placeholder, 'Any (owner/name)');
  assert.match(d.textContent!, /Events already there when you save are not run/);
  await pick(d, 'Event', 'An issue gets a label');
  assert.equal(input(d, 'Repository').placeholder, 'owner/name');
  assert.match(d.textContent!, /needs a repository written as owner\/name/);
  assert.equal((byText(d, 'Create') as HTMLButtonElement).disabled, true, 'a trigger MoPilot cannot watch is not saved');
  await type(input(d, 'Repository'), 'acme/app');
  await type(input(d, 'Label'), ' bug ');
  assert.equal((byText(d, 'Create') as HTMLButtonElement).disabled, false);
  calls.length = 0;
  await click(byText(d, 'Create'));
  const saved = savedTask();
  assert.equal(saved.rrule, undefined);
  assert.deepEqual(saved.trigger, { kind: 'github.issue-labeled', repo: 'acme/app', label: 'bug' });
  await v.unmount();
});

test('a Linear state trigger takes a state, a team and whether only mine; with a schedule too it keeps the rule', async () => {
  fx.list = [
    task('l', { name: 'Review', rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0', trigger: { kind: 'linear.issue-state', state: 'In Review' } }),
  ];
  const v = await render(both());
  await flush();
  const d = await editTask(v.host, 'Review');
  assert.equal(sel(d, 'Starts'), 'On a schedule and on an event');
  assert.equal(sel(d, 'Repeat schedule'), 'Daily');
  assert.equal(input(d, 'State').value, 'In Review');
  assert.equal(input(d, 'Team').placeholder, 'Any (team key)');
  await type(input(d, 'Team'), 'eng');
  await click(d.querySelector('[aria-label="Only issues assigned to me"]'));
  calls.length = 0;
  await click(byText(d, 'Save'));
  const saved = savedTask();
  assert.equal(saved.rrule, 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0');
  assert.deepEqual(saved.trigger, { kind: 'linear.issue-state', state: 'In Review', team: 'eng', mine: true });
  await v.unmount();
});

test('switching back to a schedule drops the trigger', async () => {
  fx.list = [task('g', { name: 'Gone', rrule: undefined, trigger: { kind: 'github.check-failed' } })];
  const v = await render(both());
  await flush();
  const d = await editTask(v.host, 'Gone');
  assert.equal(sel(d, 'Starts'), 'On an event');
  await pick(d, 'Starts', 'On a schedule');
  calls.length = 0;
  await click(byText(d, 'Save'));
  assert.equal(savedTask().trigger, undefined);
  assert.equal(typeof savedTask().rrule, 'string');
  await v.unmount();
});

test('a triggered task’s page names its trigger and says what the watcher last saw, errors in words', async () => {
  fx.list = [
    task('w', { name: 'Watcher', rrule: undefined, trigger: { kind: 'github.review-requested', repo: 'acme/app' } }),
    task('p', { name: 'Plain' }),
  ];
  fx.watch = {
    w: {
      checkedAt: 2000,
      error: 'GitHub CLI isn’t signed in, or its sign-in was revoked. Run `gh auth login` in a terminal.',
      reason: 'sign-in',
    },
  };
  fx.runs = {
    w: [
      {
        taskId: 'w',
        scheduledFor: 3000,
        status: 'started',
        chatId: 'c1',
        event: { what: 'Your review was requested on pull request #4 in acme/app', url: 'u' },
      },
    ],
  };
  const v = await render(both());
  await flush();
  assert.deepEqual(navNames(v.host), ['Watcher', 'Plain']);
  await click(byText(v.host, 'Watcher', '.sched-row'));
  await flush();
  const trigger = v.host.querySelector('[data-testid="task-trigger"]')!;
  assert.equal(trigger.textContent, 'My review is requested in acme/app');
  const line = v.host.querySelector('.sched-trigger-error')!;
  assert.match(line.textContent!, /^Can’t look for events: GitHub CLI isn’t signed in/);
  assert.match(v.host.querySelector('.sched-runs')!.textContent!, /On event.*Your review was requested on pull request #4/);
  fx.watch = { w: { checkedAt: 2000, firedAt: 3000 } };
  await changed();
  await flush();
  assert.equal(v.host.querySelector('.sched-trigger-error'), null);
  assert.match(v.host.textContent!, /Last started a run t3/);
  calls.length = 0;
  await click(byText(v.host, 'Plain', '.sched-row'));
  await flush();
  assert.equal(v.host.querySelector('[data-testid="task-trigger"]'), null);
  assert.ok(!calls.some((c) => c[0] === 'triggerStatus'), 'a task with no trigger has no watcher to ask');
  fx.watch = {};
  fx.runs = {};
  await v.unmount();
});
