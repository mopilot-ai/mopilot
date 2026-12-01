// src/harness/basicEffort.ts: a basic harness's thought levels as the picker names and orders them (opencode's variants).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { basicEffortLevels, effortOnChip, levelName } from '../src/harness/basicEffort.ts';

test('the no-variant level is Auto and reasoning off is Thinking off, never None or Default; the others are title-cased', () => {
  assert.equal(levelName('default', 'Default'), 'Auto');
  assert.equal(levelName('DEFAULT'), 'Auto');
  for (const off of ['none', 'off', 'Disabled']) assert.equal(levelName(off, 'None'), 'Thinking off');
  assert.equal(levelName('high', 'high'), 'High');
  assert.equal(levelName('max', null), 'Max');
  assert.equal(levelName('x-high', undefined), 'X High');
  assert.equal(levelName(3, ''), '3');
});

test('levels run thinking off, auto, then the model’s own in the order listed', () => {
  const real = [
    { value: 'none', name: 'None' },
    { value: 'high', name: 'High' },
    { value: 'default', name: 'Default' },
  ];
  assert.deepEqual(basicEffortLevels(real), [
    { value: 'none', name: 'Thinking off' },
    { value: 'default', name: 'Auto' },
    { value: 'high', name: 'High' },
  ]);
  assert.deepEqual(
    basicEffortLevels([{ value: 'max', name: 'max' }, { value: 'high' }, { value: 'default' }]).map((l) => l.name),
    ['Auto', 'Max', 'High'],
  );
});

test('only the no-variant level (or nothing listed) is a model with no effort', () => {
  assert.deepEqual(basicEffortLevels([{ value: 'default', name: 'Default' }]), []);
  assert.deepEqual(basicEffortLevels([]), []);
});

test('the chip names a level except the default', () => {
  assert.equal(effortOnChip('default'), false);
  assert.equal(effortOnChip('Default'), false);
  assert.equal(effortOnChip(null), false);
  assert.equal(effortOnChip(undefined), false);
  assert.equal(effortOnChip(''), false);
  assert.equal(effortOnChip('high'), true);
});
