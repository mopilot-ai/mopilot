// src/harness/basicEffort.ts: a basic harness's thought levels as the picker names and orders them (opencode's variants),
// with the agent's own default kept apart from the levels.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { basicDefault, basicEffortLevels, DEFAULT_NAME, effortOnChip, isBasicDefault, levelName } from '../src/harness/basicEffort.ts';

test('the no-variant choice is Default, as opencode calls it, and reasoning off is Thinking off; the others are title-cased', () => {
  assert.equal(DEFAULT_NAME, 'Default');
  assert.equal(levelName('default', 'Default'), 'Default');
  assert.equal(levelName('DEFAULT'), 'Default');
  for (const off of ['none', 'off', 'Disabled']) assert.equal(levelName(off, 'None'), 'Thinking off');
  assert.equal(levelName('high', 'high'), 'High');
  assert.equal(levelName('max', null), 'Max');
  assert.equal(levelName('x-high', undefined), 'X High');
  assert.equal(levelName(3, ''), '3');
});

test('levels run thinking off, then the model’s own in the order listed; the default is no level', () => {
  const real = [
    { value: 'none', name: 'None' },
    { value: 'high', name: 'High' },
    { value: 'default', name: 'Default' },
  ];
  assert.deepEqual(basicEffortLevels(real), [
    { value: 'none', name: 'Thinking off' },
    { value: 'high', name: 'High' },
  ]);
  assert.deepEqual(
    basicEffortLevels([{ value: 'max', name: 'max' }, { value: 'high' }, { value: 'default' }, { value: 'off' }]).map((l) => l.name),
    ['Thinking off', 'Max', 'High'],
  );
});

test('only the no-variant choice (or nothing listed) is a model with no effort', () => {
  assert.deepEqual(basicEffortLevels([{ value: 'default', name: 'Default' }]), []);
  assert.deepEqual(basicEffortLevels([]), []);
});

test('the agent’s own default is found as the agent gave it, and told from a level', () => {
  const own = { value: 'Default', name: 'Default' };
  assert.equal(basicDefault([{ value: 'high' }, own]), own);
  assert.equal(basicDefault([{ value: 'high' }, { value: 'none' }]), undefined);
  assert.equal(basicDefault([]), undefined);
  assert.equal(isBasicDefault('default'), true);
  assert.equal(isBasicDefault('DEFAULT'), true);
  assert.equal(isBasicDefault('high'), false);
  assert.equal(isBasicDefault(null), false);
  assert.equal(isBasicDefault(undefined), false);
});

test('the chip names a level except the default', () => {
  assert.equal(effortOnChip('default'), false);
  assert.equal(effortOnChip('Default'), false);
  assert.equal(effortOnChip(null), false);
  assert.equal(effortOnChip(undefined), false);
  assert.equal(effortOnChip(''), false);
  assert.equal(effortOnChip('high'), true);
});
