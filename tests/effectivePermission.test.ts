// Native permission projection preserves temporary restrictions, unknown boundaries and destination ownership across harnesses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectivePermission, namesNoMode, reportedPermission, standingMode } from '../shared/effectivePermission.mjs';

test('native restrictions win over saved settings and unknown reports retain the saved fallback', () => {
  for (const [native, expected] of [
    ['plan', 'plan'],
    ['dontAsk', 'read-only'],
    ['readOnly', 'read-only'],
    ['read-only', 'read-only'],
    ['bypassPermissions', 'full-access'],
    ['full-access', 'full-access'],
    ['auto', 'auto-review'],
    ['acceptEdits', 'default'],
    ['default', 'default'],
    [null, null],
    ['future', 'default'],
    ['constructor', 'default'],
    [[], 'default'],
    [['dontAsk'], 'default'],
    [['bypassPermissions'], 'default'],
    [{}, 'default'],
    [undefined, null],
  ]) {
    assert.equal(reportedPermission({ permission: native } as any), expected);
    assert.equal(effectivePermission({ permission: 'full-access' }, 'default', { permission: native } as any), expected ?? 'full-access');
  }
  assert.equal(reportedPermission(), null);
  assert.equal(effectivePermission(), 'default');
  assert.equal(effectivePermission({ permission: 'unknown' }, 'auto-review'), 'auto-review');
  assert.equal(effectivePermission({ permission: 'plan' }, 'full-access'), 'plan');
  assert.equal(effectivePermission(null, 'full-access', { plan: true, permission: 'bypassPermissions' }), 'full-access');
  assert.equal(effectivePermission(null, 'full-access', { pendingSwitch: { harness: 'claude' }, permission: 'plan' }), 'full-access');
});

test('ACP session modes and config-option modes resolve only their own declared anchor', () => {
  for (const [anchor, expected] of [
    ['readOnly', 'read-only'],
    ['ask', 'default'],
    ['auto', 'auto-review'],
    ['full', 'full-access'],
    ['future', 'default'],
    ['constructor', 'default'],
    [null, 'default'],
  ]) {
    for (const acp of [
      { modes: { currentModeId: 'own' }, anchors: { own: anchor } },
      {
        configOptions: [{ id: 'mode', category: 'mode', type: 'select', currentValue: 'own', options: [{ value: 'own' }] }],
        anchors: { own: anchor },
      },
    ])
      assert.equal(reportedPermission({ acp, permission: 'bypassPermissions' } as any, true), expected);
  }
  assert.equal(reportedPermission({ acp: {} }, true), null);
  assert.equal(reportedPermission({ acp: { modes: { currentModeId: 'unknown' } } }, true), 'default');
  assert.equal(reportedPermission({ acp: { modes: { currentModeId: 'own' }, anchors: { own: ['full'] } } } as any, true), 'default');
  assert.equal(reportedPermission(null, true), null);
  assert.equal(
    reportedPermission({ permission: 'dontAsk', acp: { modes: { currentModeId: 'own' }, anchors: { own: 'full' } } }),
    'read-only',
  );
});

test('what comes next starts from the mode last confirmed, but not from a Plan switched off since', () => {
  assert.equal(standingMode({ permission: 'plan', plan: true }), 'plan');
  assert.equal(standingMode({ permission: 'plan' }), 'plan', 'a session that says nothing of Plan is taken at its word');
  assert.equal(standingMode({ permission: 'plan', plan: false }), null);
  assert.equal(standingMode({ permission: 'default', plan: false }), 'default');
  assert.equal(standingMode({ plan: false }), null);
  assert.equal(standingMode(null), null);
});

test('a message leaves its mode to the chat unless it names Plan or a permission, or is a goal or a compaction', () => {
  for (const opts of [{}, { human: true, model: 'm' }, { goal: undefined, compact: false }])
    assert.equal(namesNoMode(opts), true, JSON.stringify(opts));
  for (const opts of [
    { plan: false },
    { plan: true },
    { permission: 'read-only' },
    { goal: 'ship it' },
    { goalRestart: 'r' },
    { acpGoalRun: { id: 'g' } },
    { compact: true },
  ])
    assert.equal(namesNoMode(opts), false, JSON.stringify(opts));
});
