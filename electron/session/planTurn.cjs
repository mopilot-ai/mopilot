// Plan-mode turn state shared by the controller's runtime, its sends and the harness event interpreter.
const crypto = require('node:crypto');
const { acpPlanOn } = require('../../shared/acpMode.mjs');
const { namesNoMode, standingMode } = require('../../shared/effectivePermission.mjs');
const { carryInputGuard } = require('./contract/inputGuard.cjs');

/** Whether the chat's session state is in plan mode: its permission, or a basic harness's own plan mode. */
function sessionPlanOf(state, kind, acpPlan) {
  return standingMode(state) === 'plan' || acpPlanOn(state?.acp, typeof acpPlan === 'function' ? acpPlan(kind) : undefined);
}

/** The plan mode a starting turn runs under: the message's own flag, its permission, else the session's. */
function turnPlanFor(state, item, kind, acpPlan) {
  const opts = item.opts ?? {};
  if (opts.plan !== undefined) return !!opts.plan;
  if (opts.permission !== undefined) return opts.permission === 'plan';
  return sessionPlanOf(state, kind, acpPlan);
}

/** A message as its turn takes it: Codex and Claude Code leave Plan on one that does not name it, so one that leaves it to the chat says the chat's. */
const withChatPlan = (state, item) =>
  state.plan === true && namesNoMode(item.opts) ? carryInputGuard(item, { ...item, opts: { ...item.opts, plan: true } }) : item;

/**
 * Settle what a starting turn plans under (`r.turnPlan`), and answer its message, which names it before a pending switch settles and hands it on. The start
 * (`r.startAttempt`) remembers a Plan it named for the chat.
 */
function beginTurnPlan(r, state, item, kind, acpPlan) {
  const named = withChatPlan(state, item);
  r.turnPlan = turnPlanFor(state, named, kind, acpPlan);
  r.startAttempt.chatPlan = named !== item;
  return named;
}

/** The message of a start that did not happen, as it waits: the Plan it took from its chat is left to the chat again, which may have left Plan by its next try. */
function waitingItem(attempt, item) {
  if (!attempt.chatPlan) return item;
  const { plan: _chats, ...opts } = item.opts;
  return carryInputGuard(item, { ...item, opts });
}

/** Whether item `q` crosses no plan, goal or compaction boundary when steered into a running turn. */
function canSteerItem(runningPlan, q) {
  const plan = q.opts?.plan;
  return !q.opts?.compact && !q.opts?.goal && (plan === undefined || !!plan === runningPlan);
}

/** Strip stale `opts.plan: true` from queued follow-ups when the turn leaves plan mode, so draining them does not re-enter plan. */
function clearQueuedPlan(queue) {
  if (!Array.isArray(queue) || !queue.some((q) => q.opts?.plan === true)) return null;
  return queue.map((q) => (q.opts?.plan === true ? carryInputGuard(q, { ...q, opts: { ...q.opts, plan: false } }) : q));
}

/** Start a turn's bookkeeping: its token, and the plan mode it runs under (the message's own, else the session's). @param {{ plan?: boolean, permission?: string }} [modes] */
function noteTurnStart(r, s, controller, chatId, prefix, uuid, modes = {}) {
  const { plan, permission } = modes;
  r.token = `${prefix}-${uuid ?? crypto.randomUUID()}`;
  r.turnPlan =
    plan !== undefined
      ? !!plan
      : permission !== undefined
        ? permission === 'plan'
        : sessionPlanOf(s, controller.kindOf?.(chatId), controller.acpPlan);
}

/**
 * A basic harness reported a new mode or config value: move its plan chip, the running turn, and stale queued flags.
 * `planPicked` names what the user picked (a mode, or a config option): the plan mode picked while the agent is already in it changes nothing on the
 * agent, and would otherwise be left on the next message with Plan off.
 */
function applyAcpPlan(controller, chatId, s, reported, marker, running) {
  const { planPicked, ...next } = reported;
  const before = acpPlanOn(s.acp, marker);
  const after = acpPlanOn(next, marker);
  if (before === after) {
    // only a pick of the plan mode itself: a model or effort pick says nothing about Plan
    const chosePlan = after && planPicked === (marker.mode ?? marker.configOption);
    return controller.state.patch(chatId, { acp: next, ...(chosePlan ? { plan: true } : {}) });
  }
  if (running) controller.rt(chatId).turnPlan = after;
  const queue = before && !after ? clearQueuedPlan(s.queue) : null;
  return controller.state.patch(chatId, { acp: next, plan: after, ...(queue ? { queue } : {}) });
}

/** Claude reported a permission mode: move the running turn's plan and clear queued plan flags when plan is approved. */
function applyClaudePlan(controller, chatId, r, s, permission, running) {
  const wasPlan = r.turnPlan || s.permission === 'plan' || s.plan;
  const inPlan = permission === 'plan';
  if (running) r.turnPlan = inPlan;
  const queue = wasPlan && !inPlan ? clearQueuedPlan(s.queue) : null;
  return controller.state.patch(chatId, { permission, plan: inPlan, ...(queue ? { queue } : {}) });
}

module.exports = {
  sessionPlanOf,
  turnPlanFor,
  beginTurnPlan,
  waitingItem,
  canSteerItem,
  clearQueuedPlan,
  noteTurnStart,
  applyAcpPlan,
  applyClaudePlan,
};
