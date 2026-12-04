// Deferred settlement for an active Claude Code goal while background tasks or a ScheduleWakeup outlive a turn (electron/harness/claude/adapter.cjs).
const { clock } = require('../../platform/ports/clock.cjs');
const { settledStatus } = require('../../../shared/claudeTaskStatus.mjs');
const { claudeGoalAfterTurn, lastGoalStatus } = require('../../../shared/claudeGoals.mjs');
const { matchesSource } = require('../../session/contract/route.cjs');
const { noteIgnored } = require('../../ignored.cjs');

/**
 * How long after the last background task ends an idle waiting goal gives the CLI to start its wake-up turn. A loaded
 * machine can queue that turn for seconds; settling early shows "Stopped" for a goal the CLI still holds.
 */
const WAKE_GRACE_MS = 5000;
const busy = (s) => s.turn === 'running' || s.turn === 'awaitingUser';
const sleep = (ms) => new Promise((r) => clock.setTimeout(r, ms));
const sessionOf = (key) => String(key).replace(/^claude:/, '');

/** Whether a top-level Claude message signals that the session has woken into a new turn (including before API TTFT). */
function isWakeActivity(m) {
  if (m.parent_tool_use_id) return false;
  return (
    m.type === 'assistant' ||
    m.type === 'stream_event' ||
    (m.type === 'system' && m.subtype === 'session_state_changed' && m.state === 'running')
  );
}

/**
 * Whether the live session on `key` still has pending background work (running non-ambient tasks or a future wake-up).
 * `api.backgroundWork` reads main's own session map, so it answers at once (a Promise would read as no work).
 */
function pendingBackgroundWork(adapter, chatId, key) {
  if (typeof adapter.api.backgroundWork === 'function') return adapter.api.backgroundWork(key);
  const running = adapter.state
    .get(chatId)
    .tasks.some(
      (t) => settledStatus(t.status) === null && !t.ambient && (!t.source || (t.source.kind === 'claude' && t.source.key === key)),
    );
  return running ? { tasks: true, wakeAt: null } : null;
}

/** Whether a transcript goal_status verdict already ended the goal (met or impossible for this objective). */
function isTerminalGoalStatus(goal, status) {
  const ours = !status?.condition || status.condition === goal.objective;
  return ours && (!!status?.met || !!status?.failed);
}

/** Delay from now until a ScheduleWakeup deadline plus wake grace. */
const deadlineDelay = (adapter, wakeAt) => Math.max(0, wakeAt - adapter.clock()) + adapter.wakeGraceMs;

/** Keep an active goal armed while background work runs; when waiting only on a wake-up deadline, schedule a fallback settle. */
function deferGoalSettlement(adapter, chatId, key, goal, pending) {
  adapter.goalTurns.add(chatId);
  adapter.goalWaiting.set(chatId, { key, goal });
  if (!pending.tasks) adapter.settleLater(key, chatId, false, deadlineDelay(adapter, pending.wakeAt), 'deadline');
}

/** The loop ended on its own. A window moving the chat to another login says so just after the result. */
function settleClaudeGoalLater(adapter, key, chatId, handingAlready, delayMs, reason) {
  const goal = adapter.goal(chatId);
  if (reason === 'result' && !handingAlready && goal?.status === 'active' && pendingBackgroundWork(adapter, chatId, key))
    adapter.goalWaiting.set(chatId, { key, goal });
  const context = adapter.captureGoalWork(chatId, key, 'settle', reason);
  const timer = clock.setTimeout(() => {
    if (!adapter.goalWorkCurrent(chatId, context)) {
      adapter.releaseGoalWork(chatId, context);
      return;
    }
    if (handingAlready || adapter.handover.delete(chatId)) {
      adapter.goalTurns.delete(chatId);
      adapter.goalWaiting.delete(chatId);
      adapter.releaseGoalWork(chatId, context);
      return;
    }
    // the goal stays active; the next result settles it
    adapter.settleGoal(key, chatId, context).catch((error) => noteIgnored('settle a Claude Code goal', error));
  }, delayMs);
  context.timer = timer;
  timer.unref();
}

/** Met (complete) or not, from the transcript's last goal check; deferred while background work is still pending. */
async function settleClaudeGoal(adapter, key, chatId, context) {
  try {
    if (context.goal?.status !== 'active') {
      adapter.goalTurns.delete(chatId);
      return;
    }
    if (!adapter.goalWorkCurrent(chatId, context)) return;
    const read = async () => {
      try {
        const text = await adapter.api.goalStatus(sessionOf(key));
        return text ? lastGoalStatus(text) : null;
      } catch {
        return null;
      }
    };
    let status = await read();
    if (!adapter.goalWorkCurrent(chatId, context)) return;
    // the CLI may still be flushing its transcript when the result arrives
    if (!status?.met && !status?.failed) {
      await sleep(400);
      if (!adapter.goalWorkCurrent(chatId, context)) return;
      status = (await read()) ?? status;
      if (!adapter.goalWorkCurrent(chatId, context)) return;
    }
    if (!isTerminalGoalStatus(context.goal, status)) {
      const pending = pendingBackgroundWork(adapter, chatId, key);
      if (pending) return deferGoalSettlement(adapter, chatId, key, context.goal, pending);
    }
    adapter.goalTurns.delete(chatId);
    adapter.goalWaiting.delete(chatId);
    adapter.setGoal(chatId, claudeGoalAfterTurn(context.goal, status, adapter.clock() / 1000));
  } finally {
    adapter.releaseGoalWork(chatId, context);
  }
}

/** Background tasks changed on `key`: if a waiting goal has no running tasks left while idle, settle after the wake grace. */
function onClaudeTasks(adapter, chatId, key) {
  const waiting = adapter.goalWaiting.get(chatId);
  if (!waiting || waiting.key !== key) return;
  let current = false;
  try {
    current = matchesSource(adapter.refOf(chatId), { kind: 'claude', key });
  } catch (error) {
    noteIgnored('read the selected session for a Claude task update', error);
  }
  if (!current || adapter.goal(chatId) !== waiting.goal) {
    adapter.goalWaiting.delete(chatId);
    return;
  }
  if (busy(adapter.state.get(chatId))) return;
  const pending = pendingBackgroundWork(adapter, chatId, key);
  if (pending?.tasks) {
    if (adapter.goalWork.settle.get(chatId)?.reason !== 'result') adapter.cancelGoalWork(chatId, 'settle');
    return;
  }
  if (pending?.wakeAt != null) {
    adapter.settleLater(key, chatId, false, deadlineDelay(adapter, pending.wakeAt), 'deadline');
    return;
  }
  const existing = adapter.goalWork.settle.get(chatId);
  if (existing?.reason === 'wake' && existing.goal === waiting.goal) return;
  adapter.settleLater(key, chatId, false, adapter.wakeGraceMs, 'wake');
}

/** A CLI exited or errored while idle with a goal waiting on its background work: hold the goal paused for Resume. */
function onClaudeClosed(adapter, chatId, key) {
  const waiting = adapter.goalWaiting.get(chatId);
  if (!waiting || waiting.key !== key) return;
  adapter.goalWaiting.delete(chatId);
  if (adapter.handover.has(chatId) || adapter.resume.has(chatId) || adapter.goal(chatId) !== waiting.goal) return;
  try {
    if (matchesSource(adapter.refOf(chatId), { kind: 'claude', key })) adapter.crashed(chatId);
  } catch (error) {
    noteIgnored('read the selected session for a closed Claude goal', error);
  }
}

module.exports = {
  WAKE_GRACE_MS,
  isWakeActivity,
  pendingBackgroundWork,
  isTerminalGoalStatus,
  deferGoalSettlement,
  settleClaudeGoalLater,
  settleClaudeGoal,
  onClaudeTasks,
  onClaudeClosed,
};
