// One step through a model's effort levels (src/harness/effortStep.ts), for the raise and lower effort keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepEffort } from '../src/harness/effortStep.ts';

const levels = ['low', 'medium', 'high'];

test('raising and lowering move one stop and stop at the ends', () => {
  assert.equal(stepEffort(levels, 'low', 1), 'medium');
  assert.equal(stepEffort(levels, 'medium', 1), 'high');
  assert.equal(stepEffort(levels, 'high', 1), null);
  assert.equal(stepEffort(levels, 'high', -1), 'medium');
  assert.equal(stepEffort(levels, 'low', -1), null);
});

test('no levels change nothing; an unknown or unset level raises to the lowest stop and has nothing to lower to', () => {
  assert.equal(stepEffort([], 'low', 1), null);
  assert.equal(stepEffort(levels, null, 1), 'low');
  assert.equal(stepEffort(levels, 'xhigh', 1), 'low');
  assert.equal(stepEffort(levels, null, -1), null);
  assert.equal(stepEffort(levels, 'xhigh', -1), null);
});

test('a choice above the top stop (several agents) lowers to the top stop and cannot be raised', () => {
  assert.equal(stepEffort(levels, 'ultra', -1, true), 'high');
  assert.equal(stepEffort(levels, 'ultra', 1, true), null);
});
