// The history of a task whose "Only run if" skips every few minutes: old skips go first so a run that started stays, the check's skips in a row are one row with their count and the time of the last run that started (counted over the whole ledger, not the newest rows), the same failure folds, and what leaves main is words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { RunLedger, KEEP_SKIPS } = require('../electron/platform/runLedger.cjs');
const { taskHistory } = require('../electron/platform/runHistory.cjs');
const { createNoticeOnce } = require('../electron/platform/noticeOnce.cjs');
const { runSummary } = require('../electron/capabilities/tools/scheduledTasks.cjs');

const dir = (t: any) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-history-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
const skip = (code = 1) => ({ status: 'skipped', reason: `gate-exit:${code}` });

test('old skips go first: a check every few minutes never pushes a run that started or failed out of the history', async (t) => {
  const l = new RunLedger({ dir: dir(t), keep: 3, keepSkips: 4 });
  for (const at of [1, 2, 3]) await l.claim('t', at, { status: at === 2 ? 'failed' : 'started', reason: 'x' });
  for (let at = 10; at < 40; at += 1) await l.claim('t', at, skip());
  const times = await l.times('t');
  assert.deepEqual(times, [39, 38, 37, 36, 3, 2, 1], 'the four newest skips and all three runs');
  // a fourth run: the oldest run goes, not a newer skip
  await l.claim('t', 50, { status: 'started' });
  assert.deepEqual(await l.times('t'), [50, 39, 38, 37, 36, 3, 2], 'the oldest of the runs leaves with the fourth');
  // skips of the other kinds (missed, previous-running) are skips too
  const m = new RunLedger({ dir: dir(t), keep: 2, keepSkips: 1 });
  await m.claim('u', 1, { status: 'started' });
  for (const at of [2, 3, 4]) await m.claim('u', at, { status: 'skipped', reason: at === 3 ? 'missed' : 'previous-running' });
  assert.deepEqual(await m.times('u'), [4, 1]);
  assert.equal(KEEP_SKIPS, 500);
});

test('the newest row folds the check’s skips in a row, with the last exit code, the count over the whole ledger, and when the last run that started was', async (t) => {
  const l = new RunLedger({ dir: dir(t), keepSkips: 5000 });
  await l.claim('t', 1000, { status: 'started', chatId: 'c1' });
  // 30 skips, then the page asks for 20 rows: the count is 30, and the run that started 30 records ago is named, not "none has started yet"
  for (let i = 1; i <= 30; i += 1) await l.claim('t', 1000 + i, skip(i === 30 ? 7 : 1));
  const rows = await taskHistory(l, 't', 20);
  assert.equal(rows.length, 2);
  const [head, ran] = rows;
  assert.deepEqual(
    [head.status, head.reason, head.gate, head.count, head.scheduledFor, head.lastStartedAt],
    ['skipped', '“Only run if” exited 7', true, 30, 1030, 1000],
    'the newest exit code, in words',
  );
  assert.equal(JSON.stringify(rows).includes('gate-exit'), false, 'the code stays in the ledger’s file');
  assert.deepEqual([ran.status, ran.count, ran.chatId], ['started', 1, 'c1']);
  assert.equal('lastStartedAt' in ran, false);
  assert.equal(JSON.parse(fs.readFileSync(l.fileOf('t', 1030), 'utf8')).reason, 'gate-exit:7');

  // nothing has started: null, and a count that reached what the ledger keeps says so
  const none = new RunLedger({ dir: dir(t), keep: 1, keepSkips: 3 });
  for (let i = 1; i <= 6; i += 1) await none.claim('n', i, skip());
  const [only] = await taskHistory(none, 'n');
  assert.deepEqual([only.count, only.lastStartedAt, only.atLeast], [3, null, true], 'the ledger kept 3: “3 or more”');
  const [few] = await taskHistory(l, 't', 20);
  assert.equal(few.atLeast, undefined, 'below what it keeps there is no “at least”');
});

test('the last run that started is found past the rows shown; a task whose newest row is a run has no note, and rows past the limit are cut', async (t) => {
  const l = new RunLedger({ dir: dir(t), keepSkips: 5000 });
  await l.claim('t', 1, { status: 'needs-approval', chatId: 'c' });
  // 25 different failures between: each its own row, so the 20 rows are all failures
  for (let i = 0; i < 25; i += 1) await l.claim('t', 10 + i, { status: 'failed', reason: `why ${i}` });
  await l.claim('t', 100, skip());
  const rows = await taskHistory(l, 't', 20);
  assert.equal(rows.length, 20);
  assert.equal(rows[0].gate, true);
  assert.equal(rows[0].lastStartedAt, 1, 'read past the 20 rows asked for');
  // newest row a run: nothing is looked for
  await l.claim('t', 200, { status: 'started' });
  const [now] = await taskHistory(l, 't', 20);
  assert.deepEqual([now.status, now.count], ['started', 1]);
  assert.equal('lastStartedAt' in now, false);
  // a manual Run now counts as a run that started
  const m = new RunLedger({ dir: dir(t) });
  await m.recordManual('m', 'chat', 'codex');
  await m.claim('m', Date.now() + 1_000_000, { status: 'skipped', reason: 'gate-exit:1' });
  const [skipped] = await taskHistory(m, 'm');
  assert.equal(typeof skipped.lastStartedAt, 'number');
  assert.equal(await taskHistory(m, 'nobody').then((r: any[]) => r.length), 0);
});

test('the same failure in a row is one row, with its count and its newest time; another reason, or a run between, starts a new row', async (t) => {
  const l = new RunLedger({ dir: dir(t) });
  const timeout = 'The “Only run if” command took over 60 seconds and was stopped.';
  await l.claim('t', 1, { status: 'failed', reason: 'The task’s folder is gone' });
  for (const at of [2, 3, 4]) await l.claim('t', at, { status: 'failed', reason: timeout, chatId: at === 4 ? 'x' : undefined });
  await l.claim('t', 5, { status: 'started' });
  await l.claim('t', 6, { status: 'failed', reason: timeout });
  await l.claim('t', 7, { status: 'failed' });
  await l.claim('t', 8, { status: 'failed' });
  const rows = await taskHistory(l, 't');
  assert.deepEqual(
    rows.map((r: any) => [r.status, r.count, r.scheduledFor]),
    [
      ['failed', 1, 8],
      ['failed', 1, 7],
      ['failed', 1, 6],
      ['started', 1, 5],
      ['failed', 3, 4],
      ['failed', 1, 1],
    ],
    'a failure with no reason stands alone',
  );
  assert.equal(rows[4].reason, timeout);
  // the skips by the check and other skips (missed) do not fold together
  const k = new RunLedger({ dir: dir(t) });
  await k.claim('k', 1, { status: 'skipped', reason: 'missed' });
  await k.claim('k', 2, { status: 'skipped', reason: 'missed' });
  await k.claim('k', 3, skip(2));
  await k.claim('k', 4, skip(3));
  assert.deepEqual(
    (await taskHistory(k, 'k')).map((r: any) => [r.reason, r.count]),
    [
      ['“Only run if” exited 3', 2],
      ['missed', 1],
      ['missed', 1],
    ],
  );
});

test('a chat’s list_task_runs row says how many it folds and when the last run that started was, in words', () => {
  const row = runSummary({
    scheduledFor: 3000,
    status: 'skipped',
    reason: '“Only run if” exited 1',
    count: 37,
    lastStartedAt: 1000,
    atLeast: true,
  });
  assert.deepEqual(row, {
    startedAt: new Date(3000).toISOString(),
    status: 'skipped',
    reason: '“Only run if” exited 1',
    count: 37,
    lastStartedAt: new Date(1000).toISOString(),
    atLeast: true,
  });
  assert.equal(runSummary({ scheduledFor: 1, status: 'skipped', count: 1, lastStartedAt: null }).lastStartedAt, null);
  assert.equal('count' in runSummary({ scheduledFor: 1, status: 'started', count: 1 }), false);
});

test('a failure is told once while its reason stays the same; a start, a skip or another reason tells the next', () => {
  const once = createNoticeOnce();
  assert.equal(once.shouldTell('t', 'timed out'), true);
  assert.equal(once.shouldTell('t', 'timed out'), false);
  assert.equal(once.shouldTell('u', 'timed out'), true, 'another task');
  assert.equal(once.shouldTell('t', 'folder gone'), true, 'another reason');
  assert.equal(once.shouldTell('t', 'folder gone'), false);
  assert.equal(once.shouldTell('t'), true, 'a start is told and ends the streak');
  assert.equal(once.shouldTell('t', 'folder gone'), true);
  once.skipped('t');
  assert.equal(once.shouldTell('t', 'folder gone'), true, 'after a skip');
});

test('a ledger that names no limit of its skips is read with the default one', async () => {
  const records = [
    { scheduledFor: 3, status: 'skipped', reason: 'gate-exit:1' },
    { scheduledFor: 2, status: 'skipped', reason: 'gate-exit:1' },
    { scheduledFor: 1, status: 'started', chatId: 'c' },
  ];
  const [head] = await taskHistory(
    {
      each: async function* () {
        yield* records;
      },
    },
    't',
  );
  assert.deepEqual([head.count, head.lastStartedAt, head.atLeast], [2, 1, undefined]);
});
