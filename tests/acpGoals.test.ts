// OpenCode and ACP harnesses without native /goal: MoPilot-managed goal binding, composer dispatch, slash command, goal loop, semantics, and quit pause.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { acpBindings } = require('../electron/harness/bindings.cjs');
const { computeCaps } = require('../electron/session/caps.cjs');
const { MAIN_TRAITS } = require('../electron/harness/family.cjs');
const { AcpGoals } = require('../electron/harness/acp/goals.cjs');
const { AcpTurns } = require('../electron/harness/acpTurns.cjs');
const { STOP } = require('../electron/session/controllerStop.cjs');
const { ExitGate } = require('../electron/platform/exitGate.cjs');

const {
  ACP_GOAL_EXTRA_ROUNDS,
  acpGoalAfterTurn,
  acpGoalContinuePrompt,
  acpGoalEdit,
  acpGoalFresh,
  acpGoalStartPrefix,
  parseAcpGoalVerdict,
} = await import('../shared/acpGoals.mjs');
const { canResumeClaudeGoal } = await import('../shared/claudeGoals.mjs');
const { claudeGoalStatusText } = await import('../src/lib/claudeGoals.ts');
const { composerGoalMessage, composerGoalReason } = await import('../src/harness/composerGoalMessage.ts');
const { acpCommands, composeCommands, resolveTyped } = await import('../src/harness/commands.ts');

test('acpBindings: opencode and ACP harnesses without native /goal bind to MoPilot managed goal; native /goal and host agents keep theirs', () => {
  assert.deepEqual(acpBindings(null, 'acp:opencode').goal, { via: 'polyfill', engine: 'goal' });
  assert.deepEqual(acpBindings({ commands: ['init', 'review', 'compact'] }, 'acp:opencode').goal, { via: 'polyfill', engine: 'goal' });
  assert.deepEqual(acpBindings({ commands: ['goal'] }, 'acp:kimi').goal, { via: 'passthrough', template: '/goal {args}' });
  assert.deepEqual(acpBindings(null, 'acp:host-claude').goal, { via: 'rpc', method: 'chat.goal' });
  assert.deepEqual(acpBindings(null, 'acp:host-codex').goal, { via: 'rpc', method: 'chat.goal' });

  const bare = { negotiated: null, provider: null, model: null, account: null, flags: {}, session: null };
  const cap = computeCaps({ kind: 'acp:opencode', ...bare }).goal;
  assert.deepEqual(cap, { state: 'sage', via: 'polyfill', engine: 'goal' });
  assert.equal(computeCaps({ kind: 'acp:opencode', ...bare, temporary: true }).goal.state, 'disabled');
  assert.equal(computeCaps({ kind: 'acp:opencode', ...bare, flags: { 'sage.goal': false } }).goal.state, 'disabled');
});

test('composerGoalReason and composerGoalMessage accept MoPilot ACP goal polyfill and preserve attachments', () => {
  const cap: any = { state: 'sage', via: 'polyfill', engine: 'goal' };
  const file: any = { kind: 'file', name: 'spec.md', path: '/spec.md' };
  assert.equal(composerGoalReason(cap, null), null);
  assert.equal(composerGoalReason(cap, 'Temporary chats cannot have goals'), 'Temporary chats cannot have goals');
  assert.deepEqual(composerGoalMessage(cap, '  make tests pass\n$&  ', [file]), {
    text: 'make tests pass\n$&',
    attachments: [file],
    options: { goal: 'make tests pass\n$&', human: true, typed: true },
  });
  assert.equal(composerGoalReason({ state: 'sage', via: 'polyfill' } as any, null), 'Goals are unavailable in this chat');
});

test('MAIN_TRAITS.acp enables managed goals and held-goal persistence', () => {
  assert.equal(MAIN_TRAITS.acp.nativeGoal, true);
  assert.equal(MAIN_TRAITS.acp.holdsGoal, true);
});

test('shared/acpGoals: verdict parsing, prompts, round transitions, limits, and edit', () => {
  assert.deepEqual(parseAcpGoalVerdict('All done!\n`[GOAL_MET]`\n'), { kind: 'met' });
  assert.deepEqual(parseAcpGoalVerdict('[GOAL_CONTINUE: step 1]\n[goal_met]'), { kind: 'met' });
  assert.deepEqual(parseAcpGoalVerdict('[GOAL_IMPOSSIBLE: missing prod creds]'), { kind: 'impossible', reason: 'missing prod creds' });
  assert.deepEqual(parseAcpGoalVerdict('[GOAL_IMPOSSIBLE]'), { kind: 'impossible', reason: null });
  assert.deepEqual(parseAcpGoalVerdict('[GOAL_BLOCKED: approve schema]'), { kind: 'blocked', reason: 'approve schema' });
  assert.deepEqual(parseAcpGoalVerdict('[GOAL_BLOCKED]'), { kind: 'blocked', reason: null });
  assert.deepEqual(parseAcpGoalVerdict('[GOAL_CONTINUE: run tests]'), { kind: 'continue', reason: 'run tests' });
  assert.deepEqual(parseAcpGoalVerdict('[GOAL_CONTINUE]'), { kind: 'continue', reason: null });
  assert.deepEqual(parseAcpGoalVerdict('working on it'), { kind: 'continue', reason: null });
  assert.deepEqual(parseAcpGoalVerdict(null), { kind: 'continue', reason: null });

  assert.match(acpGoalStartPrefix('ship it'), /\[GOAL_MET\]/);
  assert.match(acpGoalContinuePrompt('ship it', 2, 30, 'ran lint'), /round 2\/30.*Previous round note: ran lint/s);
  assert.match(acpGoalContinuePrompt('ship it', 2, null), /round 2\b/);

  const g = acpGoalFresh('c1', 'ship it', 100, 2);
  assert.equal(g.status, 'active');
  assert.deepEqual(acpGoalAfterTurn(null, { kind: 'met' }, 110), { goal: undefined, continueLoop: false });
  assert.deepEqual(acpGoalAfterTurn({ ...g, status: 'paused' }, { kind: 'met' }, 110), { goal: undefined, continueLoop: false });

  const r1 = acpGoalAfterTurn(g, { kind: 'continue', reason: 'step 1' }, 105);
  assert.equal(r1.continueLoop, true);
  assert.equal(r1.goal!.claude.iterations, 1);
  assert.equal(r1.goal!.claude.lastReason, 'step 1');
  assert.equal(r1.goal!.timeUsedSeconds, 5);

  const r2 = acpGoalAfterTurn(r1.goal, { kind: 'continue', reason: null }, 112);
  assert.equal(r2.continueLoop, false);
  assert.equal(r2.goal!.status, 'budgetLimited');
  assert.equal(r2.goal!.claude.iterations, 2);

  const met = acpGoalAfterTurn({ ...g, createdAt: Number.NaN, claude: undefined }, { kind: 'met' }, 120);
  assert.equal(met.continueLoop, false);
  assert.equal(met.goal!.status, 'complete');
  assert.equal(met.goal!.timeUsedSeconds, 0);

  const imp = acpGoalAfterTurn(g, { kind: 'impossible', reason: 'no access' }, 110);
  assert.equal(imp.continueLoop, false);
  assert.deepEqual(imp.goal!.stopReason, { kind: 'impossible', detail: 'no access' });
  const impNull = acpGoalAfterTurn(g, { kind: 'impossible', reason: null }, 110);
  assert.deepEqual(impNull.goal!.stopReason, { kind: 'impossible', detail: null });

  const blk = acpGoalAfterTurn(g, { kind: 'blocked', reason: 'need choice' }, 110);
  assert.equal(blk.continueLoop, false);
  assert.equal(blk.goal!.status, 'blocked');
  assert.equal(claudeGoalStatusText(blk.goal as any), 'Blocked');
  assert.equal(canResumeClaudeGoal(blk.goal as any), true);
  const blkNull = acpGoalAfterTurn(g, { kind: 'blocked', reason: null }, 110);
  assert.equal(blkNull.goal!.claude.lastReason, null);

  assert.equal(acpGoalEdit(g, '  new obj  ', 130)!.objective, 'new obj');
  assert.equal(acpGoalEdit(g, '   ', 130), null);
  assert.equal(acpGoalEdit(g, undefined as any, 130), null);
  assert.equal(acpGoalEdit(met.goal, 'new obj', 130), null);
  assert.equal(acpGoalEdit(null, 'new obj', 130), null);
});

test('acpCommands keeps native /goal passthrough when listed', () => {
  const nativeReg = composeCommands(acpCommands('Kimi', [{ name: 'goal', description: 'Native goal' }]));
  assert.equal(resolveTyped('/goal finish', nativeReg).kind, 'passthrough');
});

function makeHarness() {
  let nowMs = 10_000;
  let currentKey = 'acp:opencode:c1';
  const session: any = { turn: 'idle', goal: null, acp: { commands: [{ name: 'review' }] } };
  const goals: any[] = [];
  const enqueued: any[] = [];
  let enqueueImpl: (chatId: string, item: any) => Promise<any> = async (_chatId, item) => {
    enqueued.push(item);
    return { action: 'started', id: 'q1' };
  };
  let cancelled = 0;
  const g = new AcpGoals({
    state: { get: () => session },
    setGoal: (_chatId: string, next: any) => {
      session.goal = next;
      goals.push(next);
    },
    ref: () => {
      if (!currentKey) throw new Error('missing');
      return { kind: 'acp:opencode', key: currentKey };
    },
    enqueue: (chatId: string, item: any) => enqueueImpl(chatId, item),
    cancel: async () => {
      cancelled++;
    },
    clock: () => nowMs,
  });
  return {
    g,
    session,
    goals,
    enqueued,
    setNow: (ms: number) => (nowMs = ms),
    setKey: (k: string) => (currentKey = k),
    setEnqueue: (fn: typeof enqueueImpl) => (enqueueImpl = fn),
    cancelled: () => cancelled,
  };
}

test('AcpGoals: native /goal ACP harness passes through verbatim; opencode runs managed multi-round loop until [GOAL_MET]', async () => {
  const h = makeHarness();
  const startedItems: any[] = [];
  const startTurn = async (_chatId: string, _ref: any, item: any) => {
    startedItems.push(item);
    return { started: true, turnId: `t-${startedItems.length}` };
  };

  // native /goal harness (e.g., Kimi) delegates via asGoalCommand
  h.session.acp.commands = [{ name: '/goal' }];
  await h.g.startGoal(
    'c1',
    { kind: 'acp:kimi', key: 'acp:kimi:c1' },
    { text: 'ship', opts: { goal: 'ship', human: true, typed: true } },
    null,
    startTurn,
  );
  assert.equal(startedItems[0].text, '/goal ship');
  assert.equal(h.session.goal, null);

  // opencode (no native /goal): starts managed goal loop
  h.session.acp.commands = ['init', 'review', 'compact'];
  const file = { kind: 'file', name: 'a.ts', path: '/a.ts' };
  const res = await h.g.startGoal(
    'c1',
    { kind: 'acp:opencode', key: 'acp:opencode:c1' },
    { text: 'fix build', attachments: [file], opts: { goal: 'fix build', prefix: 'handoff', human: true, typed: true } },
    null,
    startTurn,
  );
  assert.equal(res.started, true);
  assert.equal(h.session.goal.status, 'active');
  assert.equal(h.session.goal.objective, 'fix build');
  assert.match(startedItems[1].opts.prefix, /handoff[\s\S]*\[MoPilot Goal Mode\]/);
  assert.deepEqual(startedItems[1].attachments, [file]);

  // Round 1 completes with [GOAL_CONTINUE: run tests] -> schedules Round 2
  h.g.onEvent('c1', {
    key: 'acp:opencode:c1',
    kind: 'update',
    turnId: 't-2',
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Edited code.\n[GOAL_CONTINUE: run tests]' } },
  });
  h.setNow(15_000);
  h.g.onEvent('c1', { key: 'acp:opencode:c1', kind: 'turnEnd', turnId: 't-2', stopReason: 'end_turn' });
  await Promise.resolve();
  assert.equal(h.session.goal.status, 'active');
  assert.equal(h.session.goal.claude.iterations, 1);
  assert.equal(h.enqueued.length, 1);
  const token = h.enqueued[0].opts.acpGoalRun;
  assert.equal(h.g.isRunCurrent('c1', token), true);
  assert.equal(h.g.isRunCurrent('c1', null), false);

  // Round 2 starts and finishes with [GOAL_MET]
  h.g.noteContinuationStarted('c1', 'acp:opencode:c1', 't-3', token);
  h.g.onEvent('c1', {
    key: 'acp:opencode:c1',
    kind: 'update',
    turnId: 't-3',
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'All green.\n[GOAL_MET]' } },
  });
  h.setNow(22_000);
  h.g.onEvent('c1', { key: 'acp:opencode:c1', kind: 'turnEnd', turnId: 't-3', stopReason: 'end_turn' });
  assert.equal(h.session.goal.status, 'complete');
  assert.equal(h.session.goal.claude.iterations, 2);
  assert.equal(h.g.isRunCurrent('c1', token), false);
});

test('AcpGoals: pause, resume, extend, edit, clear, cancel, usage limit, error, crash, and stale/switched segment retirement (A1-A5)', async () => {
  const h = makeHarness();
  const startTurn = async () => ({ started: true, turnId: 't1' });
  await h.g.startGoal('c1', { kind: 'acp:opencode', key: 'acp:opencode:c1' }, { text: 'obj', opts: { goal: 'obj' } }, null, startTurn);

  // Edit objective while active
  assert.equal(await h.g.goalAction('c1', 'edit', 'updated obj'), true);
  assert.equal(h.session.goal.objective, 'updated obj');

  // Pause while busy cancels turn; late turnEnd from retired run does not enqueue (A2)
  h.session.turn = 'running';
  await h.g.goalAction('c1', 'pause');
  assert.equal(h.session.goal.status, 'paused');
  assert.equal(h.cancelled(), 1);
  h.g.onEvent('c1', { key: 'acp:opencode:c1', kind: 'turnEnd', turnId: 't1', stopReason: 'end_turn' });
  await Promise.resolve();
  assert.equal(h.enqueued.length, 0);

  // Resume restarts round count and schedules continuation (A5)
  await h.g.goalAction('c1', 'resume');
  await Promise.resolve();
  assert.equal(h.session.goal.status, 'active');
  assert.equal(h.enqueued.length, 1);

  // Cancelled turnEnd pauses goal
  h.g.onEvent('c1', { key: 'acp:opencode:c1', kind: 'turnEnd', stopReason: 'cancelled' });
  assert.equal(h.session.goal.status, 'paused');

  // Usage limit -> usageLimited
  await h.g.goalAction('c1', 'resume');
  h.g.onEvent('c1', { key: 'acp:opencode:c1', kind: 'turnEnd', stopReason: 'end_turn', limit: { text: 'quota' } });
  assert.equal(h.session.goal.status, 'usageLimited');

  // Turn error -> stopped with error detail
  await h.g.goalAction('c1', 'resume');
  h.g.onEvent('c1', { key: 'acp:opencode:c1', kind: 'turnEnd', stopReason: 'error', error: 'boom' });
  assert.equal(h.session.goal.status, 'stopped');
  assert.deepEqual(h.session.goal.stopReason, { kind: 'error', detail: 'boom' });

  // Crash (closed) -> paused
  await h.g.goalAction('c1', 'resume');
  h.g.onEvent('c1', { key: 'acp:opencode:c1', kind: 'closed' });
  assert.equal(h.session.goal.status, 'paused');

  // Round limit -> budgetLimited -> extend gives extra rounds
  await h.g.goalAction('c1', 'resume');
  h.session.goal.claude.limit = 1;
  h.g.onEvent('c1', { key: 'acp:opencode:c1', kind: 'turnEnd', stopReason: 'end_turn' });
  assert.equal(h.session.goal.status, 'budgetLimited');
  await h.g.goalAction('c1', 'extend');
  assert.equal(h.session.goal.status, 'active');
  assert.equal(h.session.goal.claude.limit, ACP_GOAL_EXTRA_ROUNDS);

  // Switched segment retires active run (A3)
  h.setKey('codex:t2');
  const beforeEnq = h.enqueued.length;
  h.g.onEvent('c1', { key: 'acp:opencode:c1', kind: 'turnEnd', stopReason: 'end_turn' });
  assert.equal(h.enqueued.length, beforeEnq);
  h.setKey('acp:opencode:c1');

  // Clear cancels running active goal and sets null
  h.session.goal = acpGoalFresh('c1', 'x', 100);
  h.session.turn = 'running';
  await h.g.goalAction('c1', 'clear');
  assert.equal(h.session.goal, null);
  assert.equal(h.cancelled(), 2);
  // Clear with no goal is a no-op; unknown action rejects
  await h.g.goalAction('c1', 'clear');
  await assert.rejects(() => h.g.goalAction('c1', 'bogus'), /Unknown goal action/);
});

test('AcpGoals: initial start failure and continuation enqueue failures stop the goal cleanly', async () => {
  const h = makeHarness();
  const failedStart = await h.g.startGoal(
    'c1',
    { kind: 'acp:opencode', key: 'acp:opencode:c1' },
    { text: '', opts: { goal: 'ship' } },
    null,
    async () => ({ started: false, error: 'offline' }),
  );
  assert.equal(failedStart.started, false);
  assert.equal(h.session.goal.status, 'stopped');
  assert.deepEqual(h.session.goal.stopReason, { kind: 'error', detail: 'offline' });

  // Enqueue returning action: 'failed' stops the goal
  h.setEnqueue(async () => ({ action: 'failed', error: 'queue full' }));
  await h.g.goalAction('c1', 'resume');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(h.session.goal.status, 'stopped');
  assert.deepEqual(h.session.goal.stopReason, { kind: 'error', detail: 'queue full' });

  // Enqueue rejecting with Error or non-Error string stops the goal; superseded run ignores late rejection
  h.setEnqueue(async () => {
    throw new Error('ipc down');
  });
  await h.g.goalAction('c1', 'resume');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(h.session.goal.status, 'stopped');
  assert.deepEqual(h.session.goal.stopReason, { kind: 'error', detail: 'ipc down' });

  h.setEnqueue(async () => ({ action: 'failed' }));
  await h.g.goalAction('c1', 'resume');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(h.session.goal.stopReason.detail, null);

  h.setEnqueue(async () => {
    throw 'plain rejection';
  });
  await h.g.goalAction('c1', 'resume');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(h.session.goal.stopReason.detail, 'plain rejection');

  // Race: run superseded before enqueue rejects does not clobber newer run
  let rejectLate!: (e: Error) => void;
  h.setEnqueue(() => new Promise((_res, rej) => (rejectLate = rej)));
  await h.g.goalAction('c1', 'resume');
  await h.g.goalAction('c1', 'pause');
  rejectLate(new Error('stale'));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(h.session.goal.status, 'paused');
});

test('AcpGoals edge cases: default clock, ref errors, startTurn races, stale turnIds, awaitingUser, and invalid actions', async () => {
  let refThrows = false;
  let session: any = { turn: 'awaitingUser', acp: { commands: ['/other', {}] }, goal: null };
  const cancelled: string[] = [];
  const g = new AcpGoals({
    state: { get: () => session },
    setGoal: (_c: string, next: any) => (session = { ...session, goal: next }),
    ref: () => {
      if (refThrows) throw new Error('gone');
      return { kind: 'acp:opencode', key: 'acp:opencode:c1' };
    },
    enqueue: async () => ({ action: 'started', id: 'e1' }),
    cancel: async (c: string) => void cancelled.push(c),
  });
  // String /goal command counts as native
  session.acp.commands = ['/goal'];
  assert.equal(g.hasNativeGoal('c1'), true);
  session.acp.commands = [{}];
  assert.equal(g.hasNativeGoal('c1'), false);

  // startGoal with no opts falls back to item.text; empty item.text falls back to opts.goal; missing both -> empty
  await g.startGoal('c1', { key: 'acp:opencode:c1' }, { id: 'i0', attachments: [] }, null, async () => ({ started: true }));
  assert.equal(session.goal.objective, '');
  await g.startGoal('c1', { key: 'acp:opencode:c1' }, { id: 'i1', text: 'from text', attachments: [] }, null, async () => ({
    started: true,
  }));
  assert.equal(session.goal.objective, 'from text');
  // awaitingUser counts as busy on pause
  await g.pauseGoal('c1');
  assert.deepEqual(cancelled, ['c1']);

  // startGoal race: paused while startTurn is in flight
  let resolveStart!: (r: any) => void;
  const p = g.startGoal(
    'c1',
    { key: 'acp:opencode:c1' },
    { id: 'i2', text: '', attachments: [], opts: { goal: 'race goal' } },
    null,
    () => new Promise((r) => (resolveStart = r)),
  );
  await g.pauseGoal('c1');
  resolveStart({ started: false });
  await p;
  assert.equal(session.goal.status, 'paused');

  // Failed start without error message when goal is active -> detail null; and when already paused -> untouched
  await g.startGoal(
    'c1',
    { key: 'acp:opencode:c1' },
    { id: 'i3', text: 'fail', attachments: [], opts: { goal: 'fail' } },
    null,
    async () => ({
      started: false,
    }),
  );
  assert.equal(session.goal.status, 'stopped');
  assert.equal(session.goal.stopReason.detail, null);

  // noteContinuationStarted with wrong token is ignored; with valid token & omitted turnId sets turnId null
  await g.startGoal('c1', { key: 'acp:opencode:c1' }, { id: 'i4', text: 'ok', attachments: [], opts: { goal: 'ok' } }, null, async () => ({
    started: true,
    turnId: 't1',
  }));
  g.noteContinuationStarted('c1', 'acp:opencode:c1', 't2', { id: 'wrong', key: 'acp:opencode:c1' });
  const run = g.runs.get('c1');
  g.noteContinuationStarted('c1', 'acp:opencode:c1', undefined, { id: run.id, key: 'acp:opencode:c1' });
  assert.equal(run.turnId, null);
  run.turnId = 't1';

  // Ignored events: non-turnEnd/update/closed kind, empty text update, mismatched turnId turnEnd
  g.onEvent('c1', { kind: 'state', key: 'acp:opencode:c1' });
  g.onEvent('c1', {
    kind: 'update',
    key: 'acp:opencode:c1',
    turnId: 't1',
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '' } },
  });
  g.onEvent('c1', { kind: 'turnEnd', key: 'acp:opencode:c1', turnId: 'other', stopReason: 'end_turn' });
  assert.equal(session.goal.status, 'active');

  // Non-error abnormal stopReason (e.g. refusal with null error)
  g.onEvent('c1', { kind: 'turnEnd', key: 'acp:opencode:c1', turnId: 't1', stopReason: 'refusal' });
  assert.equal(session.goal.status, 'stopped');
  assert.deepEqual(session.goal.stopReason, { kind: 'error', detail: null });

  // scheduleNext with goal missing claude metadata
  g.scheduleNext('c1', { id: 'r', key: 'acp:opencode:c1' }, { objective: 'x', status: 'active' });

  // resumeGoal / extendGoal guard paths: not resumable/extendable, missing ref key, missing claude.limit
  assert.equal(await g.editGoal('c1', ''), false);
  session.goal = { ...session.goal, status: 'complete' };
  await g.resumeGoal('c1');
  await g.extendGoal('c1');
  assert.equal(session.goal.status, 'complete');
  session.goal = {
    id: 'g',
    objective: 'x',
    status: 'budgetLimited',
    createdAt: 1,
    updatedAt: 1,
    claude: { iterations: 30, limit: 30, lastReason: null },
  };
  refThrows = true;
  assert.equal(g.currentKey('c1'), null);
  await g.resumeGoal('c1');
  await g.extendGoal('c1');
  assert.equal(session.goal.status, 'budgetLimited');
  // ref() returning object without key -> currentKey returns null
  g.ref = () => ({ kind: 'acp:opencode' });
  assert.equal(g.currentKey('c1'), null);
  g.ref = () => ({ kind: 'acp:opencode', key: 'acp:opencode:c1' });
  refThrows = false;
  session.goal = { id: 'g', objective: 'x', status: 'paused', createdAt: 1, updatedAt: 1 };
  await g.resumeGoal('c1');
  assert.equal(session.goal.status, 'active');
});

test('ChatController + real AcpTurns integration: obsoleteGoalCommand, update/turnEnd/closed forwarding, and limit flag', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { SessionStore } = require('../electron/session/state.cjs');
  const { ChatController } = require('../electron/session/controller.cjs');
  const { ChatsStore } = require('../electron/platform/chats.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-goals-ctl-'));
  const chats = new ChatsStore(path.join(dir, 'threads'));
  const state = new SessionStore();
  const sentPayloads: any[] = [];
  let turnSeq = 0;
  let ctl!: any;
  const acpTurns = new AcpTurns({
    state,
    setGoal: (chatId: string, goal: any) => state.patch(chatId, { goal }),
    ref: (chatId: string) => ctl.ref(chatId),
    enqueue: (chatId: string, item: any) => ctl.send(chatId, item, null),
    cancel: async () => true,
    send: async (chatId: string, key: string, payload: any, meta: any) => ctl.acpSend(chatId, key, payload, meta),
    rename: () => {},
    readImage: async () => null,
  });
  ctl = new ChatController({
    state,
    chats,
    acpTurns,
    acp: {
      send: async (_key: string, payload: any) => {
        sentPayloads.push(payload);
        return { turnId: `t${++turnSeq}` };
      },
      cancel: async () => true,
    },
    codex: { serverObservers: new Set(), startTurn: async () => ({ started: true }) },
    claudeTurns: { startTurn: async () => ({ started: true }) },
    switcher: { perform: async () => ({ ready: true }) },
  });
  const chatId = 'acp:opencode:c1';
  const r = await ctl.send(chatId, { text: 'ship it', attachments: [], opts: { goal: 'ship it', human: true } }, 1);
  assert.equal(r.action, 'started');
  assert.equal(state.get(chatId).goal.status, 'active');
  // Real AcpHost lifecycle emits turnStart before update chunks and turnEnd
  ctl.onAcpEvent({ kind: 'turnStart', key: chatId, turnId: 't1', human: true });
  ctl.onAcpEvent({
    kind: 'update',
    key: chatId,
    turnId: 't1',
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '[GOAL_CONTINUE: keep going]' } },
  });
  ctl.onAcpEvent({ kind: 'turnEnd', key: chatId, turnId: 't1', stopReason: 'end_turn' });
  await new Promise((res) => setTimeout(res, 15));
  assert.equal(sentPayloads.length, 2);
  assert.equal(state.get(chatId).goal.claude.iterations, 1);

  // obsoleteGoalCommand checks both Claude goalRestart and ACP acpGoalRun (including pendingSwitch)
  assert.equal(ctl.obsoleteGoalCommand(chatId, { opts: { acpGoalRun: { id: 'stale', key: chatId } } }), true);
  assert.equal(ctl.obsoleteGoalCommand(chatId, { opts: { goalRestart: { id: 'r1' } } }), true);
  ctl.claudeTurns.goalRestartCurrent = () => true;
  assert.equal(ctl.obsoleteGoalCommand(chatId, { opts: { goalRestart: { id: 'r1' } } }), false);
  state.patch(chatId, { pendingSwitch: { harness: 'codex' } });
  assert.equal(ctl.obsoleteGoalCommand(chatId, { opts: { goalRestart: { id: 'r1' } } }), true);
  state.patch(chatId, { pendingSwitch: null });
  // Active run closed -> paused
  ctl.onAcpEvent({ kind: 'turnStart', key: chatId, turnId: 't2', human: false });
  ctl.onAcpEvent({ kind: 'closed', key: chatId, error: 'exited' });
  assert.equal(state.get(chatId).goal.status, 'paused');

  // Resume + limit turnEnd -> usageLimited
  await acpTurns.goalAction(chatId, 'resume');
  await new Promise((res) => setTimeout(res, 15));
  ctl.onAcpEvent({ kind: 'turnEnd', key: chatId, turnId: `t${turnSeq}`, stopReason: 'error', error: 'rate limit exceeded' });
  assert.equal(state.get(chatId).goal.status, 'usageLimited');

  // Stop pauses active goal via acpTurns.stop
  await acpTurns.goalAction(chatId, 'resume');
  await new Promise((res) => setTimeout(res, 15));
  await acpTurns.stop(chatId);
  assert.equal(state.get(chatId).goal.status, 'paused');
});

test('AcpTurns, STOP.acp, and ExitGate wire ACP managed goals cleanly', async () => {
  const sent: any[] = [];
  const bare = new AcpTurns({
    send: async (_c: string, _k: string, p: any) => (sent.push(p), { turnId: 't1' }),
    readImage: async () => null,
  });
  assert.equal(bare.goalRunCurrent('c1', { id: 'x', key: 'k' }), false);
  await assert.rejects(() => bare.goalAction('c1', 'pause'), /not available/);
  bare.onEvent('c1', { kind: 'turnEnd' });
  assert.equal(bare.stop('c1'), undefined);
  await bare.startGoal('c1', { key: 'acp:opencode:c1' }, { id: 'i1', text: 'do x', attachments: [], opts: { goal: 'do x' } }, null);
  assert.equal(sent[0].blocks[0].text, '/goal do x');

  // STOP.acp pauses goal before cancelling prompt
  const order: string[] = [];
  const stopped = await STOP.acp(
    {
      acpTurns: { stop: async () => void order.push('stopGoal') },
      acpCancel: async () => void order.push('cancel'),
    } as any,
    'c1',
    { key: 'acp:opencode:c1' },
  );
  assert.equal(stopped, true);
  assert.deepEqual(order, ['stopGoal', 'cancel']);

  // ExitGate pauses active ACP goals on quit
  const paused: string[] = [];
  const gate = new ExitGate({
    collect: async () => ({ turns: [], background: 0, goals: [{ chatId: 'c1', kind: 'acp:opencode' }], unknown: false }),
    confirm: async () => true,
    pauseAcp: async (list: any[]) => {
      paused.push(...list.map((g) => g.chatId));
    },
  });
  assert.equal(await gate.request('quit'), true);
  assert.deepEqual(paused, ['c1']);
});

test('semantics handlerFor falls back to shared acp family handler and dispatches ACP goal actions', async () => {
  const calls: any[] = [];
  mock.module('../src/harness/adapters/proxy.ts', {
    namedExports: {
      chatProxy: {
        acpGoal: async (...a: any[]) => (calls.push(['acpGoal', ...a]), true),
        send: async (...a: any[]) => (calls.push(['send', ...a]), { action: 'started', id: 's1' }),
      },
    },
  });
  let nativePrefix = 'acp:opencode';
  mock.module('../src/store/chats.ts', { namedExports: { nativeOf: (id: string) => `${nativePrefix}:${id}` } });
  const sem = await import('../src/harness/adapters/semantics.ts');
  const { ACP_HANDLERS } = await import('../src/session/harness/adapters/acpSemantics.ts');
  sem.registerSemanticLoader('acp', async () => ACP_HANDLERS);
  sem.registerSemantic('acp:host-claude', 'goal', () => 'host-handled');

  assert.equal((await sem.handlerFor('acp:host-claude', 'goal'))!({ chatId: 'c1', args: 'pause' }), 'host-handled');
  assert.equal(await sem.handlerFor('codex', 'feedback'), null);
  assert.equal(await sem.handlerFor('acp:opencode', 'feedback'), null);
  sem.registerSemanticLoader('acp:custom', async () => ({ feedback: () => 'custom-feedback' }));
  assert.equal((await sem.handlerFor('acp:custom', 'feedback'))!({ chatId: 'c1', args: '' }), 'custom-feedback');
  sem.registerSemantic('acp', 'feedback', () => 'acp-override');
  assert.equal((await sem.handlerFor('acp:opencode', 'feedback'))!({ chatId: 'c1', args: '' }), 'acp-override');
  const h = (await sem.handlerFor('acp:opencode', 'goal'))!;
  await h({ chatId: 'c1', args: 'pause' });
  await h({ chatId: 'c1', args: 'resume' });
  await h({ chatId: 'c1', args: 'extend' });
  await h({ chatId: 'c1', args: 'clear' });
  await h({ chatId: 'c1', args: 'clear human' });
  await h({ chatId: 'c1', args: 'edit new goal' });
  await h({ chatId: 'c1', args: 'pause', cap: { state: 'native', via: 'passthrough', template: '/goal {args}' } });
  assert.throws(() => h({ chatId: 'c1', args: 'budget 1000' }), /opencode/i);
  nativePrefix = 'acp:unknown-harness';
  assert.throws(() => h({ chatId: 'c1', args: 'budget 1000' }), /unknown-harness/);
  nativePrefix = 'plain';
  assert.throws(() => h({ chatId: 'c1', args: 'budget 1000' }), /This harness/);
  assert.deepEqual(calls, [
    ['acpGoal', 'c1', 'pause'],
    ['acpGoal', 'c1', 'resume'],
    ['acpGoal', 'c1', 'extend'],
    ['acpGoal', 'c1', 'clear'],
    ['acpGoal', 'c1', 'clear'],
    ['acpGoal', 'c1', 'edit', 'new goal'],
    ['send', 'c1', '/goal pause', [], { human: true }],
  ]);
});
