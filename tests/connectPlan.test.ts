// How one provider is connected from the Add provider dialog (src/components/harness/basic/connectPlan.ts): one way in, the browser
// sign-in before any other, the key behind a link, and the search over names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectPlan, matchProviders, offered } from '../src/components/harness/basic/connectPlan.ts';

const m = (index: number, kind: 'key' | 'browser', label: string) => ({ index, kind, label });

test('two sign-ins and a key: the browser sign-in starts, the key is the other way', () => {
  const plan = connectPlan({
    methods: [
      m(0, 'browser', 'ChatGPT Pro/Plus (headless)'),
      m(1, 'browser', 'ChatGPT Pro/Plus (browser)'),
      m(2, 'key', 'Manually enter API Key'),
    ],
  });
  assert.equal(plan.signIn?.index, 1);
  assert.equal(plan.key?.index, 2);
});

test('only headless or device sign-ins: the first one is used rather than none', () => {
  assert.equal(connectPlan({ methods: [m(4, 'browser', 'GitHub (device code)'), m(5, 'browser', 'headless')] }).signIn?.index, 4);
});

test('a key only has no sign-in; a sign-in only has no key', () => {
  assert.deepEqual(connectPlan({ methods: [m(0, 'key', 'API key')] }), { signIn: null, key: m(0, 'key', 'API key') });
  assert.deepEqual(connectPlan({ methods: [m(3, 'browser', 'Sign in')] }), { signIn: m(3, 'browser', 'Sign in'), key: null });
  assert.deepEqual(connectPlan({ methods: [] }), { signIn: null, key: null });
});

test('search matches a name or an id in any case, and nothing typed keeps every provider', () => {
  const rows = [
    { id: 'anthropic', name: 'Anthropic' },
    { id: 'github-copilot', name: 'GitHub Copilot' },
  ];
  assert.equal(matchProviders(rows, '  ').length, 2);
  assert.deepEqual(
    matchProviders(rows, 'COPILOT').map((r) => r.id),
    ['github-copilot'],
  );
  assert.deepEqual(
    matchProviders(rows, 'anthro').map((r) => r.id),
    ['anthropic'],
  );
  assert.deepEqual(matchProviders(rows, 'zzz'), []);
});

const p = (id: string, popular: number | null, over: Record<string, unknown> = {}) => ({
  id,
  name: id.toUpperCase(),
  connected: false,
  builtin: false,
  popular,
  ...over,
});

test('the dialog lists the popular providers first in their own order, then the rest as given, with the count that leads', () => {
  const rows = [p('a', null), p('anthropic', 1), p('b', null), p('openai', 0), p('zed', null), p('groq', 8)];
  const { list, split } = offered(rows, '');
  assert.deepEqual(
    list.map((r) => r.id),
    ['openai', 'anthropic', 'groq', 'a', 'b', 'zed'],
  );
  assert.equal(split, 3);
});

test('a connected provider, the harness’s own and a popular id the catalog lacks are not offered; no popular ones means no divider', () => {
  const rows = [p('openai', 0, { connected: true }), p('free', null, { builtin: true }), p('a', null), p('b', null)];
  const { list, split } = offered(rows, '');
  assert.deepEqual(
    list.map((r) => r.id),
    ['a', 'b'],
  );
  assert.equal(split, 0);
  // a provider from a server that names no popular ones has none (undefined)
  assert.equal(offered([{ id: 'x', name: 'X', connected: false, builtin: false } as never], '').split, 0);
});

test('searching lists the matches only, in one flat list with no popular lead', () => {
  const rows = [p('openai', 0), p('opencode-go', null), p('anthropic', 1), p('zed', null)];
  const { list, split } = offered(rows, 'open');
  assert.deepEqual(
    list.map((r) => r.id),
    ['openai', 'opencode-go'],
  );
  assert.equal(split, 0);
});
