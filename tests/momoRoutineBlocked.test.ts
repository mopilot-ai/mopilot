// A MoMo routine whose declared sources (sources/hub.cjs SOURCE_IDS) are all unready never starts (#6243,
// electron/momo/routines.cjs start, behind the momo.routinePreflight flag): a scheduled run makes no chat, no run
// record and no model call, and MoMo's main chat is told once per blocked mark, retried only if the telling itself
// failed; a manual Run now refuses instead, and a partial match runs with only its ready sources named in the prompt
// and sent to the store. Absent `sourcesReady` (the Host) or the flag off is unchanged, as before this PR.
import './support/tz-la.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakeSafe, scratch, clock } from './support/momo-fixtures.ts';
import { world, told, sweep } from './support/momo-routines.ts';

const require = createRequire(import.meta.url);
const { blockedText, notConnectedError, routinePrompt } = require('../electron/momo/routines.cjs');
const { RoutineStore } = require('../electron/momo/routineStore.cjs');
const { RunSkipped } = require('../electron/platform/scheduler.cjs');

const DAY = 86_400_000;
const taskOf = async (w: any, id: string) => (await w.service.list()).find((t: any) => t.id === id);
const skippedFor = (reason: string) => (e: any) => e instanceof RunSkipped && e.reason === reason;
const routine = {
  name: 'Morning sweep',
  prompt: 'Check the day.',
  rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
  sources: ['calendar', 'reminders'],
};
/** Ready only the ids in `up` (anything else, declared or not, is not ready). */
const readyOnly =
  (...up: string[]) =>
  (id: string) =>
    up.includes(id);

test('all declared sources missing, scheduled: no chat, no run, no model call; MoMo’s chat told once, then throws RunSkipped(blocked)', async () => {
  const w = world({ sourcesReady: readyOnly() });
  const r = await w.routines.add(routine, { approved: true });
  const task = await taskOf(w, r.id);
  await assert.rejects(w.service.run(task), skippedFor('blocked'));
  assert.deepEqual(w.started, [], 'no chat started');
  assert.deepEqual(w.sent, [], 'no message sent');
  assert.deepEqual(w.routines.openRuns(), [], 'no run recorded');
  assert.deepEqual(told(w), [['Morning sweep', false, blockedText(['calendar', 'reminders'])]]);
  // reason: 'blocked' is what the note's card (#6369, momo.routineCards) answers with its Open Sources link
  assert.equal(w.reports[0].reason, 'blocked');
  assert.equal(
    blockedText(['calendar', 'reminders']),
    'Calendar and Reminders aren’t connected, so this routine is paused. Connect them in Settings › MoMo › Sources and it starts again by itself.',
  );
  const after = w.routines.get(r.id);
  assert.deepEqual(after.blocked.sources.slice().sort(), ['calendar', 'reminders']);
  assert.equal(typeof after.blocked.since, 'number');
  assert.equal(after.blocked.toldAt, w.c.t, 'told, so toldAt is set to when it was told');
});

test('across 7 daily due times, only one is told; a report() that fails is retried the next day, then stops once it succeeds', async () => {
  let fail = true;
  const reports: any[] = [];
  const w = world({
    sourcesReady: readyOnly(),
    report: async (r: any) => {
      reports.push(r);
      return !fail;
    },
  });
  const r = await w.routines.add(routine, { approved: true });
  let succeededAt = 0;
  for (let day = 0; day < 7; day++) {
    if (day === 2) fail = false; // the third day's telling succeeds
    if (day === 2) succeededAt = w.c.t;
    const task = await taskOf(w, r.id);
    await assert.rejects(w.service.run(task), skippedFor('blocked'));
    w.c.t += DAY;
  }
  // told on day 0 (failed, retried day 1), day 1 (failed, retried day 2), day 2 (succeeded) — never again after that
  assert.equal(reports.length, 3, 'told until it succeeds, then not again');
  assert.equal(w.routines.get(r.id).blocked.toldAt, succeededAt);
});

test('a restart (a new service on the same store) does not tell again for the same blocked mark', async () => {
  const w1 = world({ sourcesReady: readyOnly() });
  const r = await w1.routines.add(routine, { approved: true });
  const task1 = await taskOf(w1, r.id);
  await assert.rejects(w1.service.run(task1), skippedFor('blocked'));
  assert.equal(told(w1).length, 1);
  // a second MomoRoutines over the same store and folder: as a restarted MoPilot
  const w2 = world({ sourcesReady: readyOnly(), dir: w1.dir });
  const task2 = await taskOf(w2, r.id);
  await assert.rejects(w2.service.run(task2), skippedFor('blocked'));
  assert.equal(told(w2).length, 0, 'the mark was already told; a restart does not retell it');
});

test('once connected, the next due time runs normally and clears the mark', async () => {
  let ready = readyOnly();
  const w = world({ sourcesReady: (id: string) => ready(id) });
  const r = await w.routines.add(routine, { approved: true });
  const task1 = await taskOf(w, r.id);
  await assert.rejects(w.service.run(task1), skippedFor('blocked'));
  assert.equal(told(w).length, 1);
  assert.ok(w.routines.get(r.id).blocked);
  // connected: the next due time runs normally, no replay backlog, and the mark is cleared
  ready = readyOnly('calendar', 'reminders');
  w.c.t += DAY;
  const task2 = await taskOf(w, r.id);
  const chatId = await w.service.run(task2);
  assert.ok(chatId);
  assert.equal(w.routines.get(r.id).blocked, undefined);
  assert.equal(told(w).length, 1, 'no new telling for a run that went ahead');
});

test('fixed then broken again before the next due time: readiness is only ever checked at a due time, so the fix was never seen and the existing mark is not retold', async () => {
  let ready = readyOnly();
  const w = world({ sourcesReady: (id: string) => ready(id) });
  const r = await w.routines.add(routine, { approved: true });
  const task1 = await taskOf(w, r.id);
  await assert.rejects(w.service.run(task1), skippedFor('blocked'));
  assert.equal(told(w).length, 1);
  // connected, then disconnected again, both well before the next due time: no run ever observes the fix
  ready = readyOnly('calendar', 'reminders');
  ready = readyOnly();
  w.c.t += DAY;
  const task2 = await taskOf(w, r.id);
  await assert.rejects(w.service.run(task2), skippedFor('blocked'));
  assert.equal(told(w).length, 1, 'the same mark, never cleared, is not retold');
  assert.equal(w.routines.get(r.id).blocked.toldAt, w.routines.get(r.id).blocked.since, 'still the original mark');
});

test('a changed declared source list, still all missing, is a new mark and is told once again', async () => {
  const w = world({ sourcesReady: readyOnly() });
  const r = await w.routines.add(routine, { approved: true });
  const task1 = await taskOf(w, r.id);
  await assert.rejects(w.service.run(task1), skippedFor('blocked'));
  assert.equal(told(w).length, 1);
  assert.deepEqual(w.routines.get(r.id).blocked.sources.slice().sort(), ['calendar', 'reminders']);
  // editing the routine's sources clears the mark outright (RoutineStore.update); still all missing next time
  await w.routines.update(r.id, { sources: ['calendar'] });
  assert.equal(w.routines.get(r.id).blocked, undefined);
  w.c.t += DAY;
  const task2 = await taskOf(w, r.id);
  await assert.rejects(w.service.run(task2), skippedFor('blocked'));
  assert.equal(told(w).length, 2, 'a changed (still all-missing) source list is a new mark, told again');
  assert.deepEqual(w.routines.get(r.id).blocked.sources, ['calendar']);
});

test('a manual Run now on an all-missing routine refuses with an Error naming the sources; no mark is written', async () => {
  const w = world({ sourcesReady: readyOnly() });
  const r = await w.routines.add(routine, { approved: true });
  const expected = notConnectedError(['calendar', 'reminders']).message;
  await assert.rejects(w.service.runNow(r.id), (e: any) => e.message === expected);
  assert.equal(expected, 'Calendar and Reminders aren’t connected. Connect them in Settings › MoMo › Sources.');
  assert.equal(w.routines.get(r.id).blocked, undefined, 'a manual refusal changes no mark');
  assert.deepEqual(told(w), [], 'nothing posted');
  assert.deepEqual(w.started, []);
});

test('blockedText/notConnectedError name an id with no label as itself (defensive: missingClause falls back to the raw id)', () => {
  assert.equal(
    blockedText(['mystery']),
    'mystery isn’t connected, so this routine is paused. Connect it in Settings › MoMo › Sources and it starts again by itself.',
  );
  assert.equal(
    notConnectedError(['calendar', 'mystery']).message,
    'Calendar and mystery aren’t connected. Connect them in Settings › MoMo › Sources.',
  );
});

test('a routine stored with no sources field at all (pre-#6243 data) reads as if it declared none: nothing to block on', async () => {
  const w = world({ sourcesReady: readyOnly() });
  const r = await w.routines.add(routine, { approved: true });
  // bypasses sourcesOf() (which always normalizes to an array): simulates a file written before this field existed
  await w.routines.json.change((s: any) => {
    const stored = s.routines.find((x: any) => x.id === r.id);
    delete stored.sources;
    return stored;
  });
  assert.equal(w.routines.get(r.id).sources, undefined);
  const task = await taskOf(w, r.id);
  const chatId = await w.service.run(task);
  assert.ok(chatId, 'no declared sources, so none can be all-missing');
  assert.equal(w.sent[0][1].text, routinePrompt(r, { ready: [], missing: [] }));
  assert.equal(w.routines.get(r.id).blocked, undefined);
});

test('partial: some sources ready, the run goes ahead with only the ready ones in its prompt; the mark is cleared', async () => {
  const w = world({ sourcesReady: readyOnly('calendar') });
  const r = await w.routines.add(routine, { approved: true });
  const task = await taskOf(w, r.id);
  const chatId = await w.service.run(task);
  assert.ok(chatId);
  assert.equal(w.sent[0][1].text, routinePrompt(r, { ready: ['calendar'], missing: ['reminders'] }));
  assert.match(w.sent[0][1].text, /It may read only Calendar\./);
  assert.match(w.sent[0][1].text, /Not connected, so leave them out and don’t mention them: Reminders\./);
  assert.equal(w.routines.get(r.id).blocked, undefined);
});

test('a routine with no sources is never blocked, with or without sourcesReady', async () => {
  for (const withSources of [true, false]) {
    const w = world(withSources ? { sourcesReady: readyOnly() } : {});
    const r = await w.routines.add(sweep, { approved: true });
    const task = await taskOf(w, r.id);
    const chatId = await w.service.run(task);
    assert.ok(chatId);
    assert.equal(w.routines.get(r.id).blocked, undefined);
  }
});

test('a source macOS refuses (needsGrant) counts as missing, the same as unconnected', async () => {
  // sourcesReady stands for hub.ready(id), which is false for needsGrant too (momoBackground.cjs wiring): the
  // service only sees a boolean, so a refused grant behaves exactly like an unconnected source
  const w = world({ sourcesReady: readyOnly() }); // "calendar" modelled as needing a grant: not ready either
  const r = await w.routines.add({ ...routine, sources: ['calendar'] }, { approved: true });
  const task = await taskOf(w, r.id);
  await assert.rejects(w.service.run(task), skippedFor('blocked'));
  assert.deepEqual(w.routines.get(r.id).blocked.sources, ['calendar']);
});

test('absent sourcesReady (the Host): a routine with sources never checks and always starts, exactly as before', async () => {
  const w = world(); // no sourcesReady at all
  const r = await w.routines.add(routine, { approved: true });
  const task = await taskOf(w, r.id);
  const chatId = await w.service.run(task);
  assert.ok(chatId);
  assert.equal(w.sent[0][1].text, routinePrompt(r));
  assert.equal(w.routines.get(r.id).blocked, undefined);
});

test('the momo.routinePreflight flag off: start() never checks sources, even with sourcesReady given', async () => {
  const w = world({ sourcesReady: readyOnly(), preflightOn: () => false });
  const r = await w.routines.add(routine, { approved: true });
  const task = await taskOf(w, r.id);
  const chatId = await w.service.run(task);
  assert.ok(chatId, 'runs even though every declared source is "not ready": the flag is off');
  assert.equal(w.sent[0][1].text, routinePrompt(r), 'the plain prompt, with no missing-sources line');
  assert.deepEqual(told(w), []);
});

test('the flag on (preflightOn true): blocks as designed, same as every other test here (preflightOn absent)', async () => {
  const w = world({ sourcesReady: readyOnly(), preflightOn: () => true });
  const r = await w.routines.add(routine, { approved: true });
  const task = await taskOf(w, r.id);
  await assert.rejects(w.service.run(task), skippedFor('blocked'));
});

// --- the store itself (electron/momo/routineStore.cjs) ---

function store() {
  const dir = scratch();
  const safe = fakeSafe();
  const START = new Date(2030, 2, 11, 9).getTime();
  const c = clock(START);
  return { s: new RoutineStore({ dir, safeStorage: safe, now: c.now }), c };
}

test('RoutineStore.markBlocked/markTold/clearBlocked: a new mark, kept since, told once, cleared', async () => {
  const { s, c } = store();
  const r = await s.add(routine, { approved: true });
  assert.equal(await s.markBlocked(r.id, ['calendar', 'reminders'], c.t), true, 'a first mark is new');
  const since = s.get(r.id).blocked.since;
  assert.deepEqual(s.get(r.id).blocked, { sources: ['calendar', 'reminders'], since, toldAt: null });
  c.t += DAY;
  // the same missing set, later: not a new mark, and `since` is kept
  assert.equal(await s.markBlocked(r.id, ['reminders', 'calendar'], c.t), false);
  assert.equal(s.get(r.id).blocked.since, since);
  await s.markTold(r.id);
  assert.equal(s.get(r.id).blocked.toldAt, c.t);
  await s.clearBlocked(r.id);
  assert.equal(s.get(r.id).blocked, undefined);
  await s.clearBlocked(r.id); // a no-op on an already-clear routine
  assert.equal(s.get(r.id).blocked, undefined);
  assert.equal(await s.markBlocked('nope', ['calendar'], c.t), false, 'no such routine');
  await s.markTold('nope'); // no such routine: nothing to throw on
});

test('RoutineStore.update that changes sources clears a blocked mark; approval and status alone keep it', async () => {
  const { s, c } = store();
  const r = await s.add(routine, { approved: false });
  await s.markBlocked(r.id, ['calendar', 'reminders'], c.t);
  await s.update(r.id, { approved: true });
  assert.ok(s.get(r.id).blocked, 'approval alone keeps the mark');
  await s.update(r.id, { status: 'PAUSED' });
  assert.ok(s.get(r.id).blocked, 'a status change alone keeps the mark');
  await s.update(r.id, { sources: ['reminders'] });
  assert.equal(s.get(r.id).blocked, undefined, 'a changed source list clears the mark');
});

test('markBlocked with a different-length source list is always a new mark (sameSources: unequal lengths are never equal)', async () => {
  const { s, c } = store();
  const r = await s.add(routine, { approved: true });
  assert.equal(await s.markBlocked(r.id, ['calendar', 'reminders'], c.t), true);
  c.t += DAY;
  assert.equal(await s.markBlocked(r.id, ['calendar'], c.t), true, 'fewer missing sources is a new mark, not the kept one');
  assert.equal(s.get(r.id).blocked.since, c.t, '`since` moved: this is the new mark');
  assert.deepEqual(s.get(r.id).blocked.sources, ['calendar']);
});

test('two concurrent markBlocked calls for the same routine combine under the lock: one new mark, not two', async () => {
  const { s, c } = store();
  const r = await s.add(routine, { approved: true });
  const [a, b] = await Promise.all([
    s.markBlocked(r.id, ['calendar', 'reminders'], c.t),
    s.markBlocked(r.id, ['calendar', 'reminders'], c.t),
  ]);
  assert.deepEqual([a, b].sort(), [false, true], 'exactly one of the two calls is the new mark');
  assert.deepEqual(s.get(r.id).blocked.sources.slice().sort(), ['calendar', 'reminders']);
});
