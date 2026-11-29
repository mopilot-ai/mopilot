// The Scheduled dialog's trigger (src/lib/triggerDraft.ts): what starts a task, the kinds to pick from, the trigger as saved, the watch's line on the task page, and a run an event started in the run list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STARTS_CHOICES, TRIGGER_CHOICES, cleanTrigger, draftProblem, fieldsOf, startsOf, watchLine } from '../src/lib/triggerDraft.ts';
import { runRow } from '../src/lib/scheduleTask.ts';

test('what starts a task: its schedule, its trigger, or both', () => {
  assert.equal(startsOf({ rrule: 'FREQ=DAILY' }), 'schedule');
  assert.equal(startsOf({ trigger: { kind: 'github.check-failed' } }), 'event');
  assert.equal(startsOf({ rrule: 'FREQ=DAILY', trigger: { kind: 'github.check-failed' } }), 'both');
  assert.deepEqual(
    STARTS_CHOICES.map(([v]) => v),
    ['schedule', 'event', 'both'],
  );
  assert.deepEqual(TRIGGER_CHOICES[0], {
    value: 'github.check-failed',
    label: 'A check fails on my pull request',
    hint: 'GitHub, as gh is signed in',
  });
  assert.equal(TRIGGER_CHOICES.at(-1)!.hint, 'Linear, with your API key');
});

test('a trigger is saved with only the fields its kind takes, trimmed, none left empty', () => {
  assert.deepEqual(fieldsOf('github.issue-labeled'), { need: ['repo', 'label'], may: [] });
  assert.deepEqual(fieldsOf('nope'), { need: [], may: [] });
  // fields typed for another kind before switching are dropped
  assert.deepEqual(cleanTrigger({ kind: 'github.check-failed', label: 'bug', repo: ' ' } as any), { kind: 'github.check-failed' });
  assert.deepEqual(cleanTrigger({ kind: 'linear.issue-state', state: ' Done ', team: 'ENG', mine: false, repo: 'a/b' } as any), {
    kind: 'linear.issue-state',
    state: 'Done',
    team: 'ENG',
    mine: false,
  });
  assert.equal(cleanTrigger({ kind: 'linear.issue-state', mine: 1 } as any).mine, undefined);
  assert.equal(
    draftProblem({ kind: 'github.issue-labeled', repo: 'a/b' }),
    'The trigger “An issue gets a label” needs a label of at most 50 characters.',
  );
  assert.equal(draftProblem({ kind: 'github.issue-labeled', repo: 'a/b', label: 'bug' }), null);
});

test('the watch’s line: why it can’t look, why a run didn’t start, when it last ran, or that it is watching', () => {
  const ago = (ms: number) => `@${ms}`;
  assert.deepEqual(watchLine(null, ago), { tone: 'ok', text: 'Waiting for its first look' });
  assert.deepEqual(watchLine({ checkedAt: 5 }, ago), { tone: 'ok', text: 'Watching. Last looked @5; no new events yet' });
  assert.deepEqual(watchLine({ checkedAt: 5, firedAt: 4 }, ago), { tone: 'ok', text: 'Last started a run @4' });
  assert.deepEqual(watchLine({ firedAt: 4, runError: 'The run didn’t start' }, ago), { tone: 'error', text: 'The run didn’t start' });
  assert.deepEqual(watchLine({ error: 'Run `gh auth login`.', reason: 'sign-in' }, ago), {
    tone: 'error',
    text: 'Can’t look for events: Run `gh auth login`.',
  });
  assert.deepEqual(watchLine({ error: 'GitHub is limiting requests.', reason: 'rate-limited' }, ago), {
    tone: 'error',
    text: 'GitHub is limiting requests.',
  });
});

test('a run an event started says which event', () => {
  assert.deepEqual(runRow({ status: 'started', event: { what: 'Issue #3 is assigned to you' } }, 'Triage'), {
    status: 'On event',
    tone: 'ran',
    detail: 'Issue #3 is assigned to you: Triage',
  });
  assert.deepEqual(runRow({ status: 'started', event: { what: 'Issue #3 is assigned to you' } }, null), {
    status: 'On event',
    tone: 'ran',
    detail: 'Issue #3 is assigned to you',
  });
  assert.equal(runRow({ status: 'failed', reason: 'x', event: { what: 'e' } }, null).status, 'Didn’t start');
});
