// Native permission projection preserves temporary restrictions, unknown boundaries and destination ownership across harnesses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  effectivePermission,
  namesNoMode,
  permissionPick,
  reportedPermission,
  standingMode,
  turnHoldsPermission,
} from '../shared/effectivePermission.mjs';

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

test('what a picker shows: a pick at once where the harness reports nothing between turns, else once it is confirmed', () => {
  const on = 'full-access';
  const was = 'default';
  for (const [keepsTurnSandbox, mode, next, held, shown, selected, waits] of [
    // nothing waits
    [true, on, on, true, on, on, null],
    [false, on, on, false, on, on, null],
    // Codex: the next turn takes the pick, a running one keeps what it started with
    [true, was, on, false, on, on, null],
    [true, was, on, true, was, on, 'turn'],
    // Claude Code: what it last confirmed, until the next message
    [false, was, on, false, was, was, 'message'],
    [false, was, on, true, was, was, 'message'],
    // Plan is left with its own switch, and one to come starts with the next message
    [true, 'plan', on, false, 'plan', 'plan', null],
    [false, 'plan', on, true, 'plan', 'plan', null],
    [true, was, 'plan', false, was, was, 'message'],
  ] as const)
    assert.deepEqual(permissionPick({ keepsTurnSandbox, mode, next, held }), { shown, selected, waits }, `${mode} to ${next}`);
});

test('a turn holds the permission it started with, but one that is still starting takes the pick', () => {
  for (const [session, held] of [
    [{ turn: 'running', activeTurn: { id: 'turn-1' } }, true],
    [{ turn: 'running', activeTurn: null }, true],
    [{ turn: 'awaitingUser', activeTurn: { id: 'turn-1' } }, true],
    [{ turn: 'idle', runningElsewhere: true }, true],
    // the harness has not named it: its settings are read on the way to it
    [{ turn: 'running', activeTurn: { id: 'pending-message-1' } }, false],
    [{ turn: 'idle', activeTurn: null, runningElsewhere: false }, false],
    [{ turn: 'crashed' }, false],
    [null, false],
    [undefined, false],
  ] as const)
    assert.equal(turnHoldsPermission(session), held, JSON.stringify(session));
});
