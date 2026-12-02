// A model's display name and provider grouping (src/harness/modelLabel.ts): its base prefix and trailing Free become tags,
// while distinct plan sub-providers (such as opencode-go) keep their plan tag and group ahead of base defaults.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupModelOptions, modelLabel, modelText } from '../src/harness/modelLabel.ts';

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

test('a distinct plan sub-provider under the harness (such as opencode-go) keeps its tag instead of colliding with the base provider', () => {
  assert.deepEqual(modelLabel('opencode-go/DeepSeek V4.1 Flash 1017', 'opencode'), {
    name: 'DeepSeek V4.1 Flash 1017',
    free: false,
    tag: 'Go',
  });
  assert.deepEqual(modelLabel('OpenCode Go/DeepSeek V4.1 Flash 1017', 'Opencode'), {
    name: 'DeepSeek V4.1 Flash 1017',
    free: false,
    tag: 'Go',
  });
  assert.deepEqual(modelLabel('opencode-pro-max/Model X', 'opencode'), {
    name: 'Model X',
    free: false,
    tag: 'Pro Max',
  });
  assert.deepEqual(modelLabel('opencode-/Bare', 'opencode'), { name: 'Bare', free: false });
  assert.deepEqual(modelLabel('OpenCode Zen/Big Pickle', 'opencode'), { name: 'Big Pickle', free: false });
  assert.deepEqual(modelLabel('OpenCodeX/Other', 'opencode'), { name: 'OpenCodeX/Other', free: false });
  assert.deepEqual(modelLabel('Anthropic/Claude Sonnet', ''), { name: 'Anthropic/Claude Sonnet', free: false });
  assert.deepEqual(modelLabel('   ', 'opencode'), { name: '   ', free: false });
  assert.equal(modelText('opencode-go/DeepSeek V4.1 Flash 1017', 'opencode'), 'DeepSeek V4.1 Flash 1017 · Go');
  assert.equal(modelText('opencode-go/LongCat 2.5 Free', 'opencode', false), 'LongCat 2.5 · Go');
  assert.equal(modelText('opencode-go/LongCat 2.5 Free', 'opencode', true), 'LongCat 2.5 · Go · Free');
});

test('groupModelOptions leaves zero- or single-provider lists flat and groups multi-provider lists with plan sub-providers first', () => {
  const flat = [
    { value: 'opencode/big-pickle', name: 'OpenCode/Big Pickle' },
    { value: 'opencode/paid', name: 'OpenCode/Paid' },
    { value: 'plain', name: 'Plain' },
    { value: 42 },
  ];
  assert.deepEqual(groupModelOptions(flat, 'OpenCode'), [{ key: 'all', label: null, items: flat }]);

  const multi = [
    { value: 'opencode/deepseek-v4.1-flash', name: 'opencode/DeepSeek V4.1 Flash 1017' },
    { value: 'opencode/big-pickle', name: 'opencode/Big Pickle' },
    { value: 'anthropic/claude-sonnet', name: 'anthropic/Claude Sonnet' },
    { value: 'opencode-go/deepseek-v4.1-flash', name: 'opencode-go/DeepSeek V4.1 Flash 1017' },
    { value: 'plain', name: 'Plain' },
  ];
  assert.deepEqual(
    groupModelOptions(multi, 'Opencode').map((g) => [g.key, g.label, g.items.map((x) => x.value)]),
    [
      ['plan:go', 'Opencode Go', ['opencode-go/deepseek-v4.1-flash']],
      ['base', 'Opencode', ['opencode/deepseek-v4.1-flash', 'opencode/big-pickle']],
      ['vendor:anthropic', 'Anthropic', ['anthropic/claude-sonnet']],
      ['other', 'Other', ['plain']],
    ],
  );

  // mixed-case prefixes and readable providerName from catalog are preferred over raw lowercase slugs
  const known = new Map([
    ['opencode/big-pickle', { providerName: 'OpenCode Zen' }],
    ['opencode-go/deepseek-v4.1-flash', { providerName: 'OpenCode Go' }],
    ['anthropic/claude-sonnet', { providerName: 'Anthropic API' }],
  ]);
  assert.deepEqual(
    groupModelOptions(
      [
        { value: 'opencode/big-pickle', name: 'OpenCode/Big Pickle' },
        { value: 'opencode-go/deepseek-v4.1-flash', name: 'opencode-go/DeepSeek V4.1 Flash 1017' },
        { value: 'anthropic/claude-sonnet', name: 'Anthropic/Claude Sonnet' },
      ],
      'opencode',
      known,
    ).map((g) => g.label),
    ['OpenCode Go', 'OpenCode Zen', 'Anthropic API'],
  );
  // mixed-case prefixes without catalog fall back to each prefix's own casing, and variant spellings merge into one group
  assert.deepEqual(
    groupModelOptions(
      [
        { value: 'opencode/a', name: 'OpenCode/A' },
        { value: 'opencode/b', name: 'OpenCode Zen/B' },
        { value: 'opencode-go/a', name: 'OpenCode Go/A' },
        { value: 'opencode-go/b', name: '' },
      ],
      'opencode',
    ).map((g) => [g.key, g.label, g.items.map((x) => x.value)]),
    [
      ['plan:go', 'OpenCode Go', ['opencode-go/a', 'opencode-go/b']],
      ['base', 'OpenCode', ['opencode/a', 'opencode/b']],
    ],
  );
  // a vendor literally named "other" keeps a distinct group key from unprefixed items
  assert.deepEqual(
    groupModelOptions(
      [
        { value: 'other/a', name: 'other/A' },
        { value: 'opencode/b', name: 'opencode/B' },
        { value: 'plain', name: 'Plain' },
      ],
      'opencode',
    ).map((g) => [g.key, g.label]),
    [
      ['vendor:other', 'Other'],
      ['base', 'opencode'],
      ['other', 'Other'],
    ],
  );
});
