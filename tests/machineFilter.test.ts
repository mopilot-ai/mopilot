// src/lib/machineFilter.ts: which machines the sidebar filter hides, as pref entries (this Mac is 'this-mac').
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { THIS_MAC, machineEntry, machineHidden, toggledMachine } from '../src/lib/machineFilter.ts';

test('this Mac and each machine have one entry; a chat of unknown ownership is never hidden', () => {
  assert.equal(machineEntry(''), THIS_MAC);
  assert.equal(machineEntry('ssh:box'), 'ssh:box');
  assert.equal(machineHidden([THIS_MAC], ''), true);
  assert.equal(machineHidden([THIS_MAC], 'ssh:box'), false);
  assert.equal(machineHidden(['ssh:box'], 'ssh:box'), true);
  assert.equal(machineHidden(['ssh:box'], null), false);
  assert.equal(machineHidden(['ssh:box'], undefined), false);
});

test('toggling turns a machine off and on again, and the entry is gone once shown', () => {
  assert.deepEqual(toggledMachine([], 'ssh:box'), ['ssh:box']);
  assert.deepEqual(toggledMachine(['ssh:box', THIS_MAC], 'ssh:box'), [THIS_MAC]);
  assert.deepEqual(toggledMachine([], ''), [THIS_MAC]);
});
