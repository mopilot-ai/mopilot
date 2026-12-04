// Goal settlement when background work outlives a turn (Claude Code, Remote Host Claude, and Codex lease retention).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SessionStore } = require('../electron/session/state.cjs');
const { ClaudeAdapter } = require('../electron/harness/claude/adapter.cjs');
const { GoalOutcomeNotes } = require('../electron/session/goalOutcomeNotes.cjs');
const { emptyTasks, reduceTasks, noteSchedule, pendingWork } = require('../electron/harness/claude/tasks.cjs');
const { reduceClaudeGoal } = require('../shared/claudeGoals.mjs');

const CHAT = 'claude:s1';
const ref = (chatId: string) => ({ kind: 'claude', id: chatId.replace(/^claude:/, ''), instance: null, key: chatId });
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const msg = (type: string, extra: any = {}, key = CHAT) => ({ key, kind: 'message', msg: { type, ...extra } });
const goalAttachment = (attachment: Record<string, unknown>) =>
  JSON.stringify({ type: 'attachment', attachment: { type: 'goal_status', ...attachment } });
const sentinel = (condition = 'ship it') => goalAttachment({ met: false, sentinel: true, condition });
const metRecord = (condition = 'ship it') =>
  goalAttachment({ met: true, condition, reason: 'all merged', durationMs: 90_000, tokens: 12_000, iterations: 2 });
const impossibleRecord = (condition = 'ship it') =>
  goalAttachment({ met: false, failed: true, condition, reason: 'blocked', durationMs: 30_000, tokens: 4_000 });

function setup({
  goalText = sentinel(),
  backgroundWork,
  now = () => 1_000_000,
  wakeGraceMs = 30,
}: {
  goalText?: string | null;
  backgroundWork?: ((key: string) => { tasks: boolean; wakeAt: number | null } | null) | undefined;
  now?: () => number;
  wakeGraceMs?: number;
} = {}) {
  const state = new SessionStore();
  const notices: any[] = [];
  const notes: any[] = [];
  const chats = {
    record: (id: string) => (id === CHAT ? { meta: { notes } } : null),
    patchMeta: (_id: string, patch: any) => {
      if (Array.isArray(patch.notes)) {
        notes.length = 0;
        notes.push(...patch.notes);
      }
      return true;
    },
  };
  const outcomeNotes = new GoalOutcomeNotes({ chats, changed: () => {}, now });
  let currentGoalText = goalText;
  let reads = 0;
  const api: any = {
    isLive: () => true,
    control: async () => {},
    title: async () => 'Title',
    rename: async () => {},
    userTitle: async () => null,
    goalStatus: async () => (reads++, currentGoalText),
    sessionCwd: () => null,
    accounts: () => ({ active: 'default', accounts: [{ id: 'default', loggedIn: true }] }),
    metered: () => false,
    ...(backgroundWork ? { backgroundWork } : {}),
  };
  const adapter = new ClaudeAdapter({
    api,
    probeInfo: () => null,
    state,
    prefs: () => null,
    send: async () => ({}),
    enqueue: () => {},
    chatOf: (key: string) => key,
    ref,
    emit: () => true,
    setGoal: (chatId: string, goal: any) => {
      const changed = state.patch(chatId, { goal });
      outcomeNotes.observe(chatId, { goal });
      return changed;
    },
    notifyGoal: (chatId: string, n: any) => void notices.push({ chatId, ...n }),
    moved: () => {},
    notifyLimit: () => {},
    graceMs: 0,
    wakeGraceMs,
    resumeMs: 0,
    now,
  });
  return {
    adapter,
    state,
    notices,
    notes,
    reads: () => reads,
    setGoalText: (text: string | null) => (currentGoalText = text),
  };
}

const activeGoal = (objective = 'ship it') => ({
  threadId: CHAT,
  objective,
  status: 'active',
  tokenBudget: null,
  tokensUsed: 0,
  timeUsedSeconds: 0,
  createdAt: 900,
  updatedAt: 900,
  claude: { iterations: 0, lastReason: null, limit: null },
});

test('Claude goal stays active when a turn ends with a running background task, then completes after the woken turn', async () => {
  let bg: { tasks: boolean; wakeAt: number | null } | null = { tasks: true, wakeAt: null };
  const t = setup({ goalText: sentinel(), backgroundWork: () => bg });
  t.adapter.observe(msg('system', { subtype: 'local_command_output', content: 'Goal set: ship it' }));
  assert.equal(t.state.get(CHAT).goal.status, 'active');

  // Turn 1 ends while the CI watch background task is still running (Stop hook did not run)
  t.adapter.observe(msg('result', { subtype: 'success' }));
  await tick(1200);
  assert.equal(t.state.get(CHAT).goal.status, 'active');
  assert.equal(t.notes.length, 0);
  assert.equal(t.notices.length, 0);

  // Background task finishes and wakes Claude into a new turn that completes the goal
  bg = null;
  t.adapter.observe({ key: CHAT, kind: 'tasks', tasks: [{ id: 'b1', status: 'completed', ambient: false }] });
  t.state.patch(CHAT, { turn: 'running' });
  t.adapter.observe(msg('assistant', { message: { content: [{ type: 'text', text: 'CI passed, merging now.' }] } }));
  await tick(60);
  assert.equal(t.state.get(CHAT).goal.status, 'active');

  t.setGoalText(metRecord());
  t.state.patch(CHAT, { turn: 'idle' });
  t.adapter.observe(msg('result', { subtype: 'success' }));
  await tick(60);
  assert.equal(t.state.get(CHAT).goal.status, 'complete');
  assert.equal(t.notes.length, 1);
  assert.match(t.notes[0].text, /^Goal achieved/);
});

test('Claude goal still settles immediately on explicit met or impossible verdict even when a background task is running', async () => {
  const met = setup({ goalText: metRecord(), backgroundWork: () => ({ tasks: true, wakeAt: null }) });
  met.state.patch(CHAT, { goal: activeGoal() });
  met.adapter.goalTurns.add(CHAT);
  met.adapter.observe(msg('result', { subtype: 'success' }));
  await tick(60);
  assert.equal(met.state.get(CHAT).goal.status, 'complete');

  const impossible = setup({ goalText: impossibleRecord(), backgroundWork: () => ({ tasks: true, wakeAt: null }) });
  impossible.state.patch(CHAT, { goal: activeGoal() });
  impossible.adapter.goalTurns.add(CHAT);
  impossible.adapter.observe(msg('result', { subtype: 'success' }));
  await tick(60);
  assert.equal(impossible.state.get(CHAT).goal.status, 'stopped');
  assert.equal(impossible.state.get(CHAT).goal.stopReason?.kind, 'impossible');
});

test('B5: Claude goal settles to stopped if the background task ends without waking Claude', async () => {
  let bg: { tasks: boolean; wakeAt: number | null } | null = { tasks: true, wakeAt: null };
  const t = setup({ goalText: sentinel(), backgroundWork: () => bg, wakeGraceMs: 25 });
  t.adapter.observe(msg('system', { subtype: 'local_command_output', content: 'Goal set: ship it' }));
  t.adapter.observe(msg('result', { subtype: 'success' }));
  await tick(1200);
  assert.equal(t.state.get(CHAT).goal.status, 'active');

  // Duplicate tasks event while already scheduling wake grace does not reset the timer; still settles
  bg = null;
  t.adapter.observe({ key: CHAT, kind: 'tasks', tasks: [{ id: 'b1', status: 'stopped', ambient: false }] });
  t.adapter.observe({ key: CHAT, kind: 'tasks', tasks: [{ id: 'b1', status: 'stopped', ambient: false }] });
  await tick(1200);
  assert.equal(t.state.get(CHAT).goal.status, 'stopped');
  assert.match(t.notes[0]?.text ?? '', /^Goal stopped before it was met/);
});

test('onClaudeTasks and onClaudeClosed handle still-running tasks, wakeAt handoff, busy turns, unreadable refs, and handover exits', async () => {
  let nowMs = 1_000_000;
  let bg: { tasks: boolean; wakeAt: number | null } | null = { tasks: true, wakeAt: null };
  const t = setup({ goalText: sentinel(), backgroundWork: () => bg, now: () => nowMs, wakeGraceMs: 20 });
  // Map multiple keys to CHAT so waiting.key !== key branches execute
  t.adapter.chatOf = () => CHAT;
  t.adapter.observe(msg('system', { subtype: 'local_command_output', content: 'Goal set: ship it' }));
  t.adapter.observe(msg('result', { subtype: 'success' }));
  await tick(1200);
  assert.equal(t.state.get(CHAT).goal.status, 'active');

  // Unrelated key is ignored even when it maps to the same chat
  t.adapter.observe({ key: 'claude:other', kind: 'tasks', tasks: [] });
  t.adapter.observe({ key: 'claude:other', kind: 'closed' });
  assert.equal(t.state.get(CHAT).goal.status, 'active');

  // Busy turn ignores tasks event
  t.state.patch(CHAT, { turn: 'running' });
  t.adapter.observe({ key: CHAT, kind: 'tasks', tasks: [] });
  t.state.patch(CHAT, { turn: 'idle' });

  // Tasks finish while a ScheduleWakeup deadline remains: schedules 'deadline' timer
  bg = { tasks: false, wakeAt: nowMs + 60_000 };
  t.adapter.observe({ key: CHAT, kind: 'tasks', tasks: [] });
  assert.equal(t.adapter.goalWork.settle.get(CHAT)?.reason, 'deadline');

  // A new background task starting cancels the 'deadline' timer; a task progress during a 'result' settle leaves it
  bg = { tasks: true, wakeAt: null };
  t.adapter.observe({ key: CHAT, kind: 'tasks', tasks: [{ id: 'b1', status: 'running', ambient: false }] });
  assert.equal(t.adapter.goalWork.settle.has(CHAT), false);
  t.adapter.settleLater(CHAT, CHAT, false, 500, 'result');
  t.adapter.observe({ key: CHAT, kind: 'tasks', tasks: [{ id: 'b1', status: 'running', ambient: false }] });
  assert.equal(t.adapter.goalWork.settle.get(CHAT)?.reason, 'result');

  // Switching from 'deadline' to null pending work schedules a short 'wake' timer instead of keeping 'deadline'
  bg = { tasks: false, wakeAt: nowMs + 60_000 };
  t.adapter.observe({ key: CHAT, kind: 'tasks', tasks: [] });
  assert.equal(t.adapter.goalWork.settle.get(CHAT)?.reason, 'deadline');
  bg = null;
  t.adapter.observe({ key: CHAT, kind: 'tasks', tasks: [] });
  assert.equal(t.adapter.goalWork.settle.get(CHAT)?.reason, 'wake');
  t.adapter.cancelGoalWork(CHAT, 'settle');

  // Stale waiting goal snapshot (replaced goal) is cleared by onClaudeTasks and ignored by onClaudeClosed
  const g = t.state.get(CHAT).goal;
  t.adapter.goalWaiting.set(CHAT, { key: CHAT, goal: activeGoal('stale') });
  t.adapter.observe({ key: CHAT, kind: 'tasks', tasks: [] });
  assert.equal(t.adapter.goalWaiting.has(CHAT), false);

  t.adapter.goalWaiting.set(CHAT, { key: CHAT, goal: activeGoal('stale') });
  t.adapter.observe({ key: CHAT, kind: 'closed' });
  assert.equal(t.state.get(CHAT).goal.status, 'active');

  // Unreadable ref on tasks clears waiting without mutating goal
  t.adapter.goalWaiting.set(CHAT, { key: CHAT, goal: g });
  const origRef = t.adapter.refOf;
  t.adapter.refOf = () => {
    throw new Error('gone');
  };
  t.adapter.observe({ key: CHAT, kind: 'tasks', tasks: [] });
  assert.equal(t.state.get(CHAT).goal.status, 'active');
  t.adapter.refOf = origRef;

  // Handover, pending resume, and unreadable ref on closed do not crash the goal
  t.adapter.goalWaiting.set(CHAT, { key: CHAT, goal: g });
  t.adapter.handover.add(CHAT);
  t.adapter.observe({ key: CHAT, kind: 'closed' });
  assert.equal(t.state.get(CHAT).goal.status, 'active');
  t.adapter.handover.delete(CHAT);

  t.adapter.goalWaiting.set(CHAT, { key: CHAT, goal: g });
  t.adapter.resume.set(CHAT, { goal: 'ship it', context: {} });
  t.adapter.observe({ key: CHAT, kind: 'closed' });
  assert.equal(t.state.get(CHAT).goal.status, 'active');
  t.adapter.resume.delete(CHAT);

  t.adapter.goalWaiting.set(CHAT, { key: CHAT, goal: g });
  t.adapter.refOf = () => {
    throw new Error('gone');
  };
  t.adapter.observe({ key: CHAT, kind: 'closed' });
  assert.equal(t.state.get(CHAT).goal.status, 'active');
});

test('Finding 1: subagent assistant/stream_event messages (parent_tool_use_id) do not cancel parent goal settlement', async () => {
  const t = setup({ goalText: sentinel(), backgroundWork: () => null });
  t.adapter.observe(msg('system', { subtype: 'local_command_output', content: 'Goal set: ship it' }));
  t.adapter.observe(msg('result', { subtype: 'success' }));
  await tick(40);
  // Ambient or late subagent output arrives during the 400ms flush wait
  t.adapter.observe(msg('assistant', { parent_tool_use_id: 'tu_sub', message: { content: [{ type: 'text', text: 'subagent' }] } }));
  t.adapter.observe(msg('stream_event', { parent_tool_use_id: 'tu_sub', event: { type: 'message_start' } }));
  await tick(1200);
  assert.equal(t.state.get(CHAT).goal.status, 'stopped');
});

test('Finding 2 & 4: task ending inside the 400ms flush window still gets wakeGraceMs, and session_state_changed running cancels wake before TTFT', async () => {
  let bg: { tasks: boolean; wakeAt: number | null } | null = { tasks: true, wakeAt: null };
  const t = setup({ goalText: sentinel(), backgroundWork: () => bg, wakeGraceMs: 120 });
  t.adapter.observe(msg('system', { subtype: 'local_command_output', content: 'Goal set: ship it' }));
  t.adapter.observe(msg('result', { subtype: 'success' }));
  await tick(50);

  // Background task finishes BEFORE the 400ms flush wait finishes
  bg = null;
  t.adapter.observe({ key: CHAT, kind: 'tasks', tasks: [{ id: 'b1', status: 'completed', ambient: false }] });
  await tick(60);
  // CLI announces session_state_changed: running before API TTFT
  t.adapter.observe(msg('system', { subtype: 'session_state_changed', state: 'running' }));
  await tick(200);
  assert.equal(t.state.get(CHAT).goal.status, 'active');

  // Woken turn meets the goal on its first check (no Stop hook feedback event)
  t.setGoalText(metRecord());
  t.adapter.observe(msg('result', { subtype: 'success' }));
  await tick(60);
  assert.equal(t.state.get(CHAT).goal.status, 'complete');
});

test('Finding 2 (crash during 400ms flush): CLI closing while background task is active pauses goal with goalCrashed', async () => {
  const t = setup({ goalText: sentinel(), backgroundWork: () => ({ tasks: true, wakeAt: null }) });
  t.adapter.observe(msg('system', { subtype: 'local_command_output', content: 'Goal set: ship it' }));
  t.adapter.observe(msg('result', { subtype: 'success' }));
  await tick(50);
  t.adapter.observe({ key: CHAT, kind: 'closed' });
  assert.equal(t.state.get(CHAT).goal.status, 'paused');
  assert.equal(t.adapter.goalCrashed.has(CHAT), true);
});

test('Finding 3: clearing a goal cleans goalTurns, and direct settleGoal with stale context or non-matching condition behaves safely', async () => {
  const t = setup({
    goalText: goalAttachment({ met: true, condition: 'other goal' }),
    backgroundWork: () => ({ tasks: true, wakeAt: null }),
  });
  t.adapter.observe(msg('system', { subtype: 'local_command_output', content: 'Goal set: ship it' }));
  assert.equal(t.adapter.goalTurns.has(CHAT), true);

  // A met record for a different objective is not terminal for this goal, so pending background work still defers
  t.adapter.observe(msg('result', { subtype: 'success' }));
  await tick(1200);
  assert.equal(t.state.get(CHAT).goal.status, 'active');

  // Clearing the goal removes chatId from goalTurns
  t.adapter.observe(msg('system', { subtype: 'local_command_output', content: 'Goal cleared' }));
  assert.equal(t.state.get(CHAT).goal, null);
  assert.equal(t.adapter.goalTurns.has(CHAT), false);

  // Calling settleGoal with a superseded context returns without touching state
  t.state.patch(CHAT, { goal: activeGoal() });
  const staleCtx = t.adapter.captureGoalWork(CHAT, CHAT, 'settle');
  t.adapter.cancelGoalWork(CHAT, 'settle');
  await t.adapter.settleGoal(CHAT, CHAT, staleCtx);
  assert.equal(t.state.get(CHAT).goal.status, 'active');
});

test('state.tasks fallback handles completed tasks, non-claude sources, and unsourced running tasks', async () => {
  const t = setup({ goalText: sentinel() });
  t.state.patch(CHAT, {
    goal: activeGoal(),
    tasks: [
      { id: 'done', status: 'completed', ambient: false, source: { kind: 'claude', key: CHAT } },
      { id: 'codex', status: 'running', ambient: false, source: { kind: 'codex', key: CHAT } },
    ],
  });
  t.adapter.goalTurns.add(CHAT);
  t.adapter.observe(msg('result', { subtype: 'success' }));
  await tick(1200);
  assert.equal(t.state.get(CHAT).goal.status, 'stopped');

  // Unsourced running non-ambient task defers settlement, and stream_event cancels wake grace
  const t2 = setup({ goalText: sentinel(), wakeGraceMs: 40 });
  t2.state.patch(CHAT, {
    goal: activeGoal(),
    tasks: [{ id: 'bg', status: 'running', ambient: false }],
  });
  t2.adapter.goalTurns.add(CHAT);
  t2.adapter.observe(msg('result', { subtype: 'success' }));
  await tick(1200);
  assert.equal(t2.state.get(CHAT).goal.status, 'active');
  t2.state.patch(CHAT, { tasks: [{ id: 'bg', status: 'completed', ambient: false }] });
  t2.adapter.observe({ key: CHAT, kind: 'tasks', tasks: [] });
  t2.adapter.observe(msg('stream_event', { event: { type: 'message_start' } }));
  await tick(80);
  assert.equal(t2.state.get(CHAT).goal.status, 'active');
});

test('createClaudeHarness turnApi.backgroundWork wires live session background tasks for both local and Host Claude', async () => {
  const { createClaudeHarness } = require('../electron/harness/claude/index.cjs');
  const h = createClaudeHarness({});
  assert.equal(h.turnApi.backgroundWork('claude:missing'), null);
});

test('B5: Claude goal waiting on ScheduleWakeup stays active until deadline and settles if no wake-up arrives', async () => {
  let nowMs = 1_000_000;
  let bg: { tasks: boolean; wakeAt: number | null } | null = { tasks: false, wakeAt: nowMs + 30 };
  const t = setup({ goalText: sentinel(), backgroundWork: () => bg, now: () => nowMs, wakeGraceMs: 20 });
  t.state.patch(CHAT, { goal: activeGoal() });
  t.adapter.goalTurns.add(CHAT);
  t.adapter.observe(msg('result', { subtype: 'success' }));
  await tick(1200);
  assert.equal(t.state.get(CHAT).goal.status, 'active');

  // Deadline passes with no wake-up
  nowMs += 100;
  bg = null;
  await tick(1200);
  assert.equal(t.state.get(CHAT).goal.status, 'stopped');
});

test('A1/A2: a wake-up turn starting during turn 1 settle aborts stale settle and still settles turn 2 to complete', async () => {
  let releaseFirstRead!: (text: string) => void;
  let call = 0;
  const t = setup({ goalText: sentinel(), backgroundWork: () => null });
  t.adapter.api.goalStatus = () => {
    call++;
    if (call === 1) return new Promise<string>((r) => (releaseFirstRead = r));
    return Promise.resolve(metRecord());
  };
  t.state.patch(CHAT, { goal: activeGoal() });
  t.adapter.goalTurns.add(CHAT);
  t.adapter.observe(msg('result', { subtype: 'success' }));
  await tick(20);
  assert.equal(call, 1);

  // Background task wakes Claude into turn 2 while turn 1's transcript read is still pending
  t.state.patch(CHAT, { turn: 'running' });
  t.adapter.observe(msg('assistant', { message: { content: [{ type: 'text', text: 'Continuing.' }] } }));
  releaseFirstRead(sentinel());
  await tick(40);
  assert.equal(t.state.get(CHAT).goal.status, 'active');

  // Turn 2 finishes with goal met
  t.state.patch(CHAT, { turn: 'idle' });
  t.adapter.observe(msg('result', { subtype: 'success' }));
  await tick(60);
  assert.equal(t.state.get(CHAT).goal.status, 'complete');
});

test('B5: CLI closing while idle waiting on a background task pauses the active goal for Resume', async () => {
  const t = setup({ goalText: sentinel(), backgroundWork: () => ({ tasks: true, wakeAt: null }) });
  t.state.patch(CHAT, { goal: activeGoal() });
  t.adapter.goalTurns.add(CHAT);
  t.adapter.observe(msg('result', { subtype: 'success' }));
  await tick(1200);
  assert.equal(t.state.get(CHAT).goal.status, 'active');

  // CLI process exits while idle
  t.adapter.observe({ key: CHAT, kind: 'closed' });
  assert.equal(t.state.get(CHAT).goal.status, 'paused');
  assert.equal(t.adapter.goalCrashed.has(CHAT), true);
});

test('A3/I2: ambient tasks and tasks from another Claude segment do not defer settlement; switched-away exit does not touch new goal', async () => {
  // Without api.backgroundWork, fallback inspects state.tasks
  const t = setup({ goalText: sentinel() });
  t.state.patch(CHAT, {
    goal: activeGoal(),
    tasks: [
      { id: 'amb', status: 'running', ambient: true, source: { kind: 'claude', key: CHAT } },
      { id: 'other', status: 'running', ambient: false, source: { kind: 'claude', key: 'claude:old' } },
    ],
  });
  t.adapter.goalTurns.add(CHAT);
  t.adapter.observe(msg('result', { subtype: 'success' }));
  await tick(1200);
  assert.equal(t.state.get(CHAT).goal.status, 'stopped');

  // Active task on current segment via state.tasks fallback DOES defer
  const t2 = setup({ goalText: sentinel() });
  t2.state.patch(CHAT, {
    goal: activeGoal(),
    tasks: [{ id: 'bg', status: 'running', ambient: false, source: { kind: 'claude', key: CHAT } }],
  });
  t2.adapter.goalTurns.add(CHAT);
  t2.adapter.observe(msg('result', { subtype: 'success' }));
  await tick(1200);
  assert.equal(t2.state.get(CHAT).goal.status, 'active');

  // Chat switches to a replacement segment: old CLI exit must not pause the new segment's goal
  t2.adapter.refOf = () => ({ kind: 'claude', id: 's2', instance: null, key: 'claude:s2' });
  t2.adapter.observe({ key: CHAT, kind: 'closed' });
  assert.equal(t2.state.get(CHAT).goal.status, 'active');
});

test('tasks.cjs pendingWork reports running non-ambient tasks and future ScheduleWakeup deadlines', () => {
  assert.equal(pendingWork(null, 1000), null);
  const s = { tasks: emptyTasks(), sched: { crons: 0, wakeAt: 0 } };
  assert.equal(pendingWork(s, 1000), null);

  reduceTasks(s.tasks, { type: 'system', subtype: 'task_started', task_id: 'b1', is_backgrounded: true }, 1000);
  assert.deepEqual(pendingWork(s, 1000), { tasks: true, wakeAt: null });

  noteSchedule(
    s.sched,
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'ScheduleWakeup', input: { delaySeconds: 60 } }] } },
    1000,
  );
  assert.deepEqual(pendingWork(s, 1000), { tasks: true, wakeAt: 121_000 });

  reduceTasks(s.tasks, { type: 'system', subtype: 'task_notification', task_id: 'b1', status: 'completed' }, 2000);
  assert.deepEqual(pendingWork(s, 2000), { tasks: false, wakeAt: 121_000 });
  assert.equal(pendingWork(s, 121_000), null);
});

test('reduceClaudeGoal revives a stopped goal without stopReason on a matching check, but ignores paused or terminal stops', () => {
  const ctx = { chatId: CHAT, limit: null, now: 200 };
  const stopped = { ...activeGoal(), status: 'stopped' };
  const revived = reduceClaudeGoal(stopped, { kind: 'check', condition: 'ship it', reason: 'still open' }, ctx);
  assert.equal(revived?.status, 'active');
  assert.equal(revived?.claude?.iterations, 1);
  assert.equal(revived?.claude?.lastReason, 'still open');

  // Mismatched condition or explicit stopReason must not revive
  assert.equal(reduceClaudeGoal(stopped, { kind: 'check', condition: 'other', reason: 'x' }, ctx), undefined);
  assert.equal(
    reduceClaudeGoal(
      { ...stopped, stopReason: { kind: 'impossible', detail: 'no' } },
      { kind: 'check', condition: 'ship it', reason: 'x' },
      ctx,
    ),
    undefined,
  );
  assert.equal(
    reduceClaudeGoal(
      { ...stopped, stopReason: { kind: 'error', detail: 'oom' } },
      { kind: 'check', condition: 'ship it', reason: 'x' },
      ctx,
    ),
    undefined,
  );
});
