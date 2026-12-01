// A model's display name (src/harness/modelLabel.ts): its harness's prefix and a trailing Free are not the model's name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modelLabel, modelText } from '../src/harness/modelLabel.ts';

test('the harness prefix goes, Free becomes a flag, other makers and slashes elsewhere stay', () => {
  assert.deepEqual(modelLabel('OpenCode/Big Pickle', 'opencode'), { name: 'Big Pickle', free: false });
  assert.deepEqual(modelLabel('OpenCode/DeepSeek V4.1 Flash Free', 'opencode'), { name: 'DeepSeek V4.1 Flash', free: true });
  assert.deepEqual(modelLabel('Kilo Gateway/Claude Sonnet 4', 'Kilo'), { name: 'Claude Sonnet 4', free: false });
  assert.deepEqual(modelLabel('Anthropic/Claude Sonnet', 'opencode'), { name: 'Anthropic/Claude Sonnet', free: false });
  assert.deepEqual(modelLabel('Llama 3/70b', 'opencode'), { name: 'Llama 3/70b', free: false });
  assert.deepEqual(modelLabel('OpenCode/', 'opencode'), { name: 'OpenCode/', free: false });
  assert.deepEqual(modelLabel('Free', 'x'), { name: 'Free', free: false });
  assert.deepEqual(modelLabel(' Big Free ', ''), { name: 'Big', free: true });
});

test('as one line of text: the name, Free as a suffix, nothing for no model', () => {
  assert.equal(modelText('OpenCode / Hy4 flash Free', 'opencode'), 'Hy4 flash · Free');
  assert.equal(modelText('OpenCode/Big Pickle', 'opencode'), 'Big Pickle');
  assert.equal(modelText(null, 'opencode'), null);
});

test('the harness’s own data wins over the name: a model it says is not free loses a Free in its name, one it says is free gains the tag', () => {
  assert.deepEqual(modelLabel('OpenCode/Big Pickle Free', 'opencode', false), { name: 'Big Pickle', free: false });
  assert.deepEqual(modelLabel('OpenCode/Big Pickle', 'opencode', true), { name: 'Big Pickle', free: true });
  assert.deepEqual(modelLabel('Big Pickle Free', 'opencode', undefined), { name: 'Big Pickle', free: true });
});
