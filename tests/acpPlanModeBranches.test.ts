// Branch coverage for applying a message's Plan toggle to an ACP session (electron/harness/acp/planMode.cjs)
// and the config-option exit path in shared/acpMode.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { acpPlanExit } from '../shared/acpMode.mjs';

const require = createRequire(import.meta.url);
const { applyPlanMode } = require('../electron/harness/acp/planMode.cjs');

const modeMarker = { mode: 'plan' };
const configMarker = { configOption: 'mode', value: 'plan' };

function setup(plan: any, state: any, { anchors = {}, extra = {} }: any = {}) {
  const calls: any[] = [];
  const chat: any = { key: 'k', harness: 'h', state, ...extra };
  const host = {
    quirksOf: () => ({ plan, anchors }),
    setMode: async (_key, value) => void calls.push(['mode', value]),
    setConfigOption: async (_key, id, value) => void calls.push(['config', id, value]),
    assertChatCurrent: () => void calls.push(['current']),
  };
  return { chat, host, calls };
}

const modes = (currentModeId, ids = ['ask', 'plan']) => ({
  modes: { currentModeId, availableModes: ids.map((id) => ({ id })) },
});
const config = (currentValue, values = ['ask', 'plan']) => ({
  configOptions: [{ id: 'mode', category: 'mode', type: 'select', currentValue, options: values.map((value) => ({ value })) }],
});

test('applyPlanMode: nothing to do for a missing plan flag, an isolated chat, or a harness without a plan marker', async () => {
  const a = setup(modeMarker, modes('ask'));
  await applyPlanMode(a.host, a.chat, undefined);
  await applyPlanMode(a.host, { ...a.chat, isolated: true }, true);
  const b = setup(undefined, modes('ask'));
  await applyPlanMode(b.host, b.chat, true);
  assert.deepEqual([...a.calls, ...b.calls], []);
});

test('applyPlanMode: entering a mode plan sets it and remembers the prior mode', async () => {
  const a = setup(modeMarker, modes('ask'));
  await applyPlanMode(a.host, a.chat, true);
  assert.deepEqual(a.calls, [['mode', 'plan'], ['current']]);
  assert.deepEqual(a.chat.planBefore, { via: 'mode', value: 'ask' });
});

test('applyPlanMode: entering a mode plan already on, unavailable, or with no prior mode', async () => {
  const on = setup(modeMarker, modes('plan'));
  await applyPlanMode(on.host, on.chat, true);
  assert.deepEqual(on.calls, []);

  const unavailable = setup(modeMarker, modes('ask', ['ask']));
  await applyPlanMode(unavailable.host, unavailable.chat, true);
  assert.deepEqual(unavailable.calls, []);

  const fresh = setup(modeMarker, { modes: { availableModes: [{ id: 'plan' }] } });
  await applyPlanMode(fresh.host, fresh.chat, true);
  assert.deepEqual(fresh.calls, [['mode', 'plan'], ['current']]);
  assert.equal(fresh.chat.planBefore, undefined);

  const noModes = setup(modeMarker, { modes: { currentModeId: 'ask' } });
  await applyPlanMode(noModes.host, noModes.chat, true);
  assert.deepEqual(noModes.calls, [['mode', 'plan'], ['current']]);
  assert.deepEqual(noModes.chat.planBefore, { via: 'mode', value: 'ask' });

  const noMarkerKind = setup({ value: 'plan' }, modes('ask'));
  await applyPlanMode(noMarkerKind.host, noMarkerKind.chat, true);
  assert.deepEqual(noMarkerKind.calls, []);
});

test('applyPlanMode: leaving a mode plan restores the prior mode or the quirks ask mode', async () => {
  const prior = setup(modeMarker, modes('plan'));
  prior.chat.planBefore = { via: 'mode', value: 'ask' };
  await applyPlanMode(prior.host, prior.chat, false);
  assert.deepEqual(prior.calls, [['mode', 'ask'], ['current']]);

  const fallback = setup(modeMarker, modes('plan'), { anchors: { ask: 'ask' } });
  fallback.chat.planBefore = { via: 'mode', value: 'gone' };
  await applyPlanMode(fallback.host, fallback.chat, false);
  assert.deepEqual(fallback.calls, [['mode', 'ask'], ['current']]);

  const none = setup(modeMarker, modes('plan', ['plan']));
  none.chat.planBefore = { via: 'mode', value: 'ask' };
  await applyPlanMode(none.host, none.chat, false);
  assert.deepEqual(none.calls, []);

  const noModes = setup(modeMarker, { modes: { currentModeId: 'plan' } });
  noModes.chat.planBefore = { via: 'mode', value: 'ask' };
  await applyPlanMode(noModes.host, noModes.chat, false);
  assert.deepEqual(noModes.calls, [['mode', 'ask'], ['current']]);
});

test('applyPlanMode: a chat already out of plan, or opened in plan, leaves without a mode call', async () => {
  const idle = setup(modeMarker, modes('ask'));
  await applyPlanMode(idle.host, idle.chat, false);
  assert.deepEqual(idle.calls, []);
  assert.equal(idle.chat.openedInPlan, false);

  const opened = setup(modeMarker, modes('plan'), { extra: { openedInPlan: true } });
  await applyPlanMode(opened.host, opened.chat, false);
  assert.deepEqual(opened.calls, []);
  assert.equal(opened.chat.openedInPlan, false);
});

test('applyPlanMode: entering a config plan needs the option and a plan value', async () => {
  const missing = setup(configMarker, {});
  await applyPlanMode(missing.host, missing.chat, true);
  assert.deepEqual(missing.calls, []);

  const unsupported = setup(configMarker, config('ask', ['ask']));
  await applyPlanMode(unsupported.host, unsupported.chat, true);
  assert.deepEqual(unsupported.calls, []);

  const prior = setup(configMarker, config('ask'));
  await applyPlanMode(prior.host, prior.chat, true);
  assert.deepEqual(prior.calls, [['config', 'mode', 'plan'], ['current']]);
  assert.deepEqual(prior.chat.planBefore, { via: 'config', configId: 'mode', value: 'ask' });

  const fresh = setup(configMarker, {
    configOptions: [{ id: 'mode', category: 'mode', type: 'select', options: [{ value: 'plan' }] }],
  });
  await applyPlanMode(fresh.host, fresh.chat, true);
  assert.deepEqual(fresh.calls, [['config', 'mode', 'plan'], ['current']]);
  assert.equal(fresh.chat.planBefore, undefined);
});

test('applyPlanMode: leaving a config plan restores its prior value or the option default', async () => {
  const prior = setup(configMarker, config('plan'));
  prior.chat.planBefore = { via: 'config', configId: 'mode', value: 'ask' };
  await applyPlanMode(prior.host, prior.chat, false);
  assert.deepEqual(prior.calls, [['config', 'mode', 'ask'], ['current']]);

  const textOpt = setup(configMarker, {
    configOptions: [
      { id: 'other', type: 'select', currentValue: 'x' },
      { id: 'mode', type: 'text', currentValue: 'plan' },
    ],
  });
  textOpt.chat.planBefore = { via: 'config', configId: 'mode', value: 'ask' };
  await applyPlanMode(textOpt.host, textOpt.chat, false);
  assert.deepEqual(textOpt.calls, [['config', 'mode', 'ask'], ['current']]);

  const other = setup(
    { configOption: 'collaboration_mode', value: 'plan' },
    {
      configOptions: [
        {
          id: 'collaboration_mode',
          category: 'other',
          type: 'select',
          currentValue: 'plan',
          options: [{ value: 'default' }, { value: 'plan' }],
        },
      ],
    },
  );
  await applyPlanMode(other.host, other.chat, false);
  assert.deepEqual(other.calls, [['config', 'collaboration_mode', 'default'], ['current']]);

  const noExit = setup(
    { configOption: 'collaboration_mode', value: 'plan' },
    {
      configOptions: [{ id: 'collaboration_mode', category: 'other', type: 'select', currentValue: 'plan', options: [{ value: 'plan' }] }],
    },
  );
  await applyPlanMode(noExit.host, noExit.chat, false);
  assert.deepEqual(noExit.calls, []);

  const missing = setup(configMarker, { configOptions: [] });
  missing.chat.planBefore = { via: 'config', configId: 'mode', value: 'ask' };
  await applyPlanMode(missing.host, missing.chat, false);
  assert.deepEqual(missing.calls, []);
});

test('acpPlanExit: the config marker path checks the plan value, the option category, and its values', () => {
  const off = { plan: { configOption: 'collaboration_mode', value: 'plan' }, configOptions: [] };
  assert.equal(acpPlanExit(off), null);

  const noOption = {
    plan: { configOption: 'collaboration_mode', value: 'plan' },
    configOptions: [{ id: 'other', category: 'other', type: 'select', currentValue: 'plan', options: [{ value: 'plan' }] }],
  };
  assert.equal(acpPlanExit(noOption), null);

  const onlyPlan = {
    plan: { configOption: 'collaboration_mode', value: 'plan' },
    configOptions: [{ id: 'collaboration_mode', category: 'other', type: 'select', currentValue: 'plan', options: [{ value: 'plan' }] }],
  };
  assert.equal(acpPlanExit(onlyPlan), null);

  const first = {
    plan: { configOption: 'collaboration_mode', value: 'plan' },
    configOptions: [
      {
        id: 'collaboration_mode',
        category: 'other',
        type: 'select',
        currentValue: 'plan',
        options: [{ value: 'plan' }, { value: 'workspace-write' }],
      },
    ],
  };
  assert.deepEqual(acpPlanExit(first), { via: 'config', configId: 'collaboration_mode', modeId: 'workspace-write' });

  const modeOption = {
    plan: { configOption: 'mode', value: 'plan' },
    anchors: { ask: 'ask' },
    configOptions: [
      {
        id: 'mode',
        category: 'mode',
        type: 'select',
        currentValue: 'plan',
        options: [{ value: 'ask' }, { value: 'plan' }],
      },
    ],
  };
  assert.deepEqual(acpPlanExit(modeOption), { via: 'config', configId: 'mode', modeId: 'ask' });
});
