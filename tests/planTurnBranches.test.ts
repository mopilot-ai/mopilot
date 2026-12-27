// Branch coverage for the plan-turn state helpers (electron/session/planTurn.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  sessionPlanOf,
  turnPlanFor,
  canSteerItem,
  clearQueuedPlan,
  noteTurnStart,
  applyAcpPlan,
  applyClaudePlan,
} = require('../electron/session/planTurn.cjs');

const controller = () => {
  const calls: any[] = [];
  const runtime: any = {};
  return {
    calls,
    runtime,
    state: { patch: (chatId, patch) => void calls.push(['patch', chatId, patch]) },
    rt: (chatId) => (calls.push(['rt', chatId]), runtime),
  };
};

test('sessionPlanOf reads the permission, the session plan marker, and tolerates a partial controller', () => {
  assert.equal(sessionPlanOf(undefined, 'acp:x'), false);
  assert.equal(sessionPlanOf({ permission: 'plan' }, 'acp:x'), true);
  assert.equal(sessionPlanOf({ permission: 'plan', plan: false }, 'codex'), false, 'switched off since its last turn');
  const marker = { mode: 'plan' };
  assert.equal(
    sessionPlanOf({ acp: { modes: { currentModeId: 'plan' } } }, 'acp:x', () => marker),
    true,
  );
  assert.equal(sessionPlanOf({ acp: { plan: marker, modes: { currentModeId: 'plan' } } }, 'acp:x'), true);
  assert.equal(sessionPlanOf({ acp: null }, 'acp:x', null), false);
});

test('turnPlanFor prefers the message flag, then its permission, then the session', () => {
  assert.equal(turnPlanFor({ permission: 'plan' }, { opts: { plan: false } }), false);
  assert.equal(turnPlanFor({ permission: 'plan' }, { opts: { plan: true } }), true);
  assert.equal(turnPlanFor({ permission: 'plan' }, { opts: { permission: 'plan' } }), true);
  assert.equal(turnPlanFor({ permission: 'plan' }, { opts: { permission: 'default' } }), false);
  assert.equal(turnPlanFor({ permission: 'plan' }, {}), true);
  assert.equal(turnPlanFor({ permission: 'default' }, { opts: {} }), false);
});

test('canSteerItem refuses a goal, a compaction, or a different plan mode', () => {
  assert.equal(canSteerItem(false, { opts: { compact: { args: 'x' } } }), false);
  assert.equal(canSteerItem(false, { opts: { goal: 'x' } }), false);
  assert.equal(canSteerItem(true, { opts: {} }), true);
  assert.equal(canSteerItem(true, { opts: { plan: true } }), true);
  assert.equal(canSteerItem(false, { opts: { plan: true } }), false);
  assert.equal(canSteerItem(false, { opts: { plan: false } }), true);
});

test('clearQueuedPlan strips only the plan flag and leaves other items alone', () => {
  assert.equal(clearQueuedPlan(undefined), null);
  assert.equal(clearQueuedPlan([]), null);
  assert.equal(clearQueuedPlan([{ opts: { plan: false } }]), null);
  const untouched = { opts: { plan: false } };
  const noOpts = { id: 'no-opts' };
  const [changed, same, missing] = clearQueuedPlan([{ id: 'a', opts: { plan: true, human: true } }, untouched, noOpts]);
  assert.equal(changed.opts.plan, false);
  assert.equal(changed.opts.human, true);
  assert.equal(same, untouched);
  assert.equal(missing, noOpts);
});

test('noteTurnStart writes the token and the plan mode from the message or the session', () => {
  const plan = (modes: any, extra = {}) => {
    const r: any = {};
    noteTurnStart(r, { permission: 'plan' }, { kindOf: () => 'acp:x', acpPlan: () => null }, 'c', 'ct', 'uuid', modes);
    return { ...r, ...extra };
  };
  assert.deepEqual(plan({ plan: true }), { token: 'ct-uuid', turnPlan: true });
  assert.deepEqual(plan({ plan: false }), { token: 'ct-uuid', turnPlan: false });
  assert.deepEqual(plan({ permission: 'plan' }), { token: 'ct-uuid', turnPlan: true });
  assert.deepEqual(plan({ permission: 'default' }), { token: 'ct-uuid', turnPlan: false });
  assert.deepEqual(plan({}), { token: 'ct-uuid', turnPlan: true });

  const partial: any = {};
  noteTurnStart(partial, { permission: 'default' }, {}, 'c', 'at', undefined);
  assert.match(partial.token, /^at-/);
  assert.equal(partial.turnPlan, false);
});

test('applyAcpPlan moves the chip, the running turn and stale queued flags only on a change', () => {
  const off = { acp: { modes: { currentModeId: 'ask' } }, queue: [] };
  const on = { acp: { modes: { currentModeId: 'plan' } } };
  const marker = { mode: 'plan' };

  const unchanged = controller();
  applyAcpPlan(unchanged, 'c', off, off.acp, marker, true);
  assert.deepEqual(unchanged.calls, [['patch', 'c', { acp: off.acp }]]);

  const entering = controller();
  applyAcpPlan(entering, 'c', off, on.acp, marker, true);
  assert.deepEqual(entering.runtime, { turnPlan: true });
  assert.deepEqual(entering.calls.at(-1), ['patch', 'c', { acp: on.acp, plan: true }]);

  const leaving = controller();
  const queue = [{ id: 'q', opts: { plan: true } }];
  applyAcpPlan(leaving, 'c', { acp: on.acp, queue }, off.acp, marker, false);
  const patch = leaving.calls.at(-1)![2];
  assert.equal(patch.plan, false);
  assert.equal(patch.queue[0].opts.plan, false);

  const idle = controller();
  applyAcpPlan(idle, 'c', { acp: on.acp, queue: [] }, off.acp, marker, false);
  assert.deepEqual(idle.calls.at(-1), ['patch', 'c', { acp: off.acp, plan: false }]);
});

test('applyClaudePlan moves the running turn and clears queued plan flags when plan ends', () => {
  const leaving = controller();
  const runtime = { turnPlan: true };
  applyClaudePlan(leaving, 'c', runtime, { permission: 'plan', queue: [{ id: 'q', opts: { plan: true } }] }, 'default', true);
  assert.equal(runtime.turnPlan, false);
  const patch = leaving.calls.at(-1)![2];
  assert.equal(patch.permission, 'default');
  assert.equal(patch.plan, false);
  assert.equal(patch.queue[0].opts.plan, false);

  const fromSession = controller();
  applyClaudePlan(fromSession, 'c', {}, { permission: 'plan', queue: [] }, 'default', false);
  assert.deepEqual(fromSession.calls.at(-1), ['patch', 'c', { permission: 'default', plan: false }]);

  const fromFlag = controller();
  applyClaudePlan(fromFlag, 'c', {}, { plan: true, queue: [] }, 'default', false);
  assert.deepEqual(fromFlag.calls.at(-1), ['patch', 'c', { permission: 'default', plan: false }]);

  const entering = controller();
  applyClaudePlan(entering, 'c', {}, { permission: 'default', queue: [] }, 'plan', false);
  assert.deepEqual(entering.calls.at(-1), ['patch', 'c', { permission: 'plan', plan: true }]);
});

test("applyAcpPlan: the user's pick of the plan mode turns Plan on even when the agent is in it already", () => {
  const marker = { mode: 'plan' };
  const inPlan = { modes: { currentModeId: 'plan' } };
  const asking = { modes: { currentModeId: 'default' } };
  const patched = (before: any, reported: any) => {
    const c = controller();
    applyAcpPlan(c as any, 'c', { acp: before, plan: false, queue: [] } as any, reported, marker, false);
    return c.calls;
  };
  const has = (calls: any[]) => JSON.stringify(calls);
  assert.match(has(patched(inPlan, { ...inPlan, planPicked: 'plan' })), /"plan":true/);
  assert.doesNotMatch(has(patched(inPlan, inPlan)), /"plan":true/, 'a usage update moves nothing');
  assert.doesNotMatch(has(patched(asking, { ...asking, planPicked: 'plan' })), /"plan":true/);
  assert.doesNotMatch(has(patched(inPlan, { ...inPlan, planPicked: 'plan' })), /planPicked/, 'the flag stays out of the chat');
  assert.doesNotMatch(has(patched(inPlan, { ...inPlan, planPicked: 'model' })), /"plan":true/, 'a model pick says nothing about Plan');
  // an agent whose plan mode is a config option: the pick of that option
  const option = { configOption: 'mode', value: 'plan' };
  const config = { configOptions: [{ id: 'mode', currentValue: 'plan' }] };
  const c = controller();
  applyAcpPlan(c as any, 'c', { acp: config, plan: false, queue: [] } as any, { ...config, planPicked: 'mode' }, option, false);
  assert.match(has(c.calls), /"plan":true/);
});
