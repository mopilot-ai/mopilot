// shared/acpMode.mjs: a basic harness's mode from session modes or a mode config option, and select values with groups.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  acpCurrentMode,
  acpHasPermissionModes,
  acpInPlanMode,
  acpModeControl,
  acpPlanExit,
  anchoredRows,
  selectValues,
} from '../shared/acpMode.mjs';

test('selectValues: groups flattened; no options, or entries that are not objects, give none', () => {
  assert.deepEqual(
    selectValues({ options: [{ value: 1, name: 'a' }, { group: 'g', name: 'G', options: [{ value: 2, name: 'b' }] }, null] }),
    [
      { value: 1, name: 'a' },
      { value: 2, name: 'b' },
    ],
  );
  assert.deepEqual(selectValues(null), []);
  assert.deepEqual(selectValues({ options: 'x' }), []);
});

test('acpModeControl: session modes first, with names and descriptions defaulted', () => {
  const c = acpModeControl({ modes: { currentModeId: 'ask', availableModes: [{ id: 'ask', name: 'Ask', description: 'd' }, { id: 7 }] } });
  assert.deepEqual(c, {
    via: 'mode',
    configId: null,
    current: 'ask',
    options: [
      { id: 'ask', name: 'Ask', description: 'd' },
      { id: '7', name: '7', description: null },
    ],
  });
  assert.equal(acpModeControl({ modes: { currentModeId: 3, availableModes: [{ id: 'a', name: 'A' }] } })!.current, null);
});

test('acpModeControl: else a select config option of category "mode", its string values only', () => {
  const opt = {
    id: 'mode',
    category: 'mode',
    type: 'select',
    currentValue: 'plan',
    options: [{ value: 'build', name: 'build', description: 'B' }, { value: 'plan' }, { value: 3 }],
  };
  assert.deepEqual(acpModeControl({ modes: { currentModeId: 'x', availableModes: [] }, configOptions: [opt] }), {
    via: 'config',
    configId: 'mode',
    current: 'plan',
    options: [
      { id: 'build', name: 'build', description: 'B' },
      { id: 'plan', name: 'plan', description: null },
    ],
  });
  assert.equal(acpModeControl({ configOptions: [{ ...opt, currentValue: true }] })!.current, null);
  // not a select, no string values, no mode option, nothing declared
  assert.equal(acpModeControl({ configOptions: [{ ...opt, type: 'boolean' }] }), null);
  assert.equal(acpModeControl({ configOptions: [{ ...opt, options: [{ value: 1 }] }] }), null);
  assert.equal(acpModeControl({ configOptions: [{ id: 'model', category: 'model', type: 'select', options: [{ value: 'a' }] }] }), null);
  assert.equal(acpModeControl({ configOptions: 'x' }), null);
  assert.equal(acpModeControl(null), null);
});

test('acpCurrentMode: the modes current id, else the mode option, else none', () => {
  assert.equal(acpCurrentMode({ modes: { currentModeId: 'm' } }), 'm');
  assert.equal(
    acpCurrentMode({
      configOptions: [{ id: 'mode', category: 'mode', type: 'select', currentValue: 'plan', options: [{ value: 'plan' }] }],
    }),
    'plan',
  );
  assert.equal(acpCurrentMode({}), null);
  assert.equal(acpCurrentMode(undefined), null);
});

test('plan mode: only a mode called plan, and it is left for the mode that asks, through the call its mode takes', () => {
  const modes = (current: string) => ({
    modes: { currentModeId: current, availableModes: [{ id: 'plan' }, { id: 'build' }, { id: 'ask' }] },
  });
  const anchors = { plan: 'readOnly', build: 'full', ask: 'ask' };
  assert.equal(acpInPlanMode(modes('Plan')), true);
  assert.equal(acpInPlanMode(modes('ask')), false);
  assert.equal(acpInPlanMode(null), false);
  assert.deepEqual(acpPlanExit({ ...modes('plan'), anchors }), { via: 'mode', configId: null, modeId: 'ask' });
  assert.equal(acpPlanExit({ ...modes('ask'), anchors }), null);
  assert.equal(acpPlanExit({ ...modes('plan'), anchors: { plan: 'readOnly' } }), null);
  assert.equal(acpPlanExit(modes('plan')), null);
  const cfg = {
    configOptions: [{ id: 'm', category: 'mode', type: 'select', currentValue: 'plan', options: [{ value: 'plan' }, { value: 'ask' }] }],
  };
  assert.deepEqual(acpPlanExit({ ...cfg, anchors }), { via: 'config', configId: 'm', modeId: 'ask' });
});

test("acpHasPermissionModes: true only when a session declares a mode that is not one of the agent's own", () => {
  assert.equal(acpHasPermissionModes(null, []), false, 'no mode control at all');
  assert.equal(
    acpHasPermissionModes({ modes: { currentModeId: 'build', availableModes: [{ id: 'build' }] } }, ['build']),
    false,
    "every declared mode is the agent's own",
  );
  assert.equal(
    acpHasPermissionModes({ modes: { currentModeId: 'build', availableModes: [{ id: 'build' }, { id: 'ask' }] } }, ['build']),
    true,
    "one declared mode is not the agent's own: permissions are usable",
  );
});

test("anchoredRows: skips a mode that is the agent's own even when it is anchored, and one with no anchor at all", () => {
  const options = [{ id: 'build' }, { id: 'ask' }, { id: 'mystery' }];
  const anchors = { build: 'full', ask: 'ask' };
  assert.deepEqual(anchoredRows(options, anchors, ['build']), [{ id: 'ask', permission: 'default' }]);
});

test('anchoredRows: a harness declaring no anchors at all gives no rows, not a crash', () => {
  assert.deepEqual(anchoredRows([{ id: 'build' }], null, []), []);
  assert.deepEqual(anchoredRows([{ id: 'build' }], undefined, []), []);
});
