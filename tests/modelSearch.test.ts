// src/harness/modelSearch.ts: the picker's model search ranking, typo tolerance, accent folding and the saved favorite keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { favoriteKey, favoritesOf, fold, modelKey, searchModels, PAGE, type SearchModel } from '../src/harness/modelSearch.ts';

const m = (agent: string, id: string, label: string, over: Partial<SearchModel> = {}): SearchModel => ({
  agent,
  agentLabel: agent === 'claude' ? 'Claude Code' : agent,
  id,
  label,
  ...over,
});
const MODELS = [
  m('claude', 'opus', 'Opus 5.5'),
  m('claude', 'sonnet', 'Sonnet 5.5'),
  m('codex', 'gpt-5.5-codex', 'GPT-5.5 Codex'),
  m('opencode', 'anthropic/claude-sonnet', 'Claude Sonnet', { provider: 'Anthropic' }),
  m('opencode', 'moonshot/kimi-k2', 'Kimi K2', { provider: 'Moonshot AI' }),
  m('opencode', 'café/crème', 'Crème brûlée'),
];
const ids = (list: SearchModel[]) => list.map((x) => x.id);

test('fold lowercases and drops accents, composed or decomposed', () => {
  assert.equal(fold('Crème Brûlée'), 'creme brulee');
  assert.equal(fold('cafe\u0301'), 'cafe');
});

test('favorite keys name the agent without its acp: prefix, so This Mac and a machine share a star', () => {
  assert.equal(favoriteKey('acp:opencode', 'x/y'), favoriteKey('opencode', 'x/y'));
  assert.notEqual(favoriteKey('claude', 'opus'), favoriteKey('codex', 'opus'));
  assert.equal(modelKey(MODELS[0]), favoriteKey('claude', 'opus'));
});

test('saved favorites keep only distinct well-formed keys, capped', () => {
  const ok = favoriteKey('claude', 'opus');
  assert.deepEqual(favoritesOf([ok, ok, 'no-separator', 7, null]), [ok]);
  assert.deepEqual(favoritesOf('nope'), []);
  assert.deepEqual(favoritesOf(undefined), []);
  const many = Array.from({ length: 300 }, (_, i) => favoriteKey('a', String(i)));
  assert.equal(favoritesOf(many).length, 200);
});

test('an empty query lists everything as the agents gave it', () => {
  assert.deepEqual(ids(searchModels(MODELS, '  ')), ids(MODELS));
});

test('a query matches the name, the id, the provider and the agent, each word on its own', () => {
  assert.deepEqual(ids(searchModels(MODELS, 'opus')), ['opus']);
  assert.deepEqual(ids(searchModels(MODELS, 'moonshot')), ['moonshot/kimi-k2']);
  assert.deepEqual(ids(searchModels(MODELS, 'anthropic')), ['anthropic/claude-sonnet']);
  assert.deepEqual(ids(searchModels(MODELS, 'codex gpt')), ['gpt-5.5-codex']);
  assert.deepEqual(ids(searchModels(MODELS, 'claude code opus')), ['opus']);
  assert.deepEqual(ids(searchModels(MODELS, 'nothing like it')), []);
});

test('a name that starts with the query leads one that only mentions it', () => {
  assert.deepEqual(ids(searchModels(MODELS, 'sonnet')).slice(0, 2), ['sonnet', 'anthropic/claude-sonnet']);
  // the id's slash and dots split words: a word start matches inside an id
  assert.deepEqual(ids(searchModels(MODELS, 'kimi')), ['moonshot/kimi-k2']);
});

test('accents are ignored in the query and in the names', () => {
  assert.deepEqual(ids(searchModels(MODELS, 'creme')), ['café/crème']);
  assert.deepEqual(ids(searchModels(MODELS, 'brûlée')), ['café/crème']);
  assert.deepEqual(ids(searchModels(MODELS, 'cafe\u0301')), ['café/crème']);
});

test('a typo in a long enough word is forgiven: a wrong, missing, extra or swapped letter, or letters left out', () => {
  assert.deepEqual(ids(searchModels(MODELS, 'sonet')), ['sonnet', 'anthropic/claude-sonnet']);
  assert.deepEqual(ids(searchModels(MODELS, 'sonnnet')), ['sonnet', 'anthropic/claude-sonnet']);
  assert.deepEqual(ids(searchModels(MODELS, 'sonnte')), ['sonnet', 'anthropic/claude-sonnet']);
  assert.deepEqual(ids(searchModels(MODELS, 'sonnat')), ['sonnet', 'anthropic/claude-sonnet']);
  assert.deepEqual(ids(searchModels(MODELS, 'moonshoot')), ['moonshot/kimi-k2']);
  assert.deepEqual(ids(searchModels(MODELS, 'mnshot')), ['moonshot/kimi-k2']);
  assert.deepEqual(ids(searchModels(MODELS, 'opas')), ['opus']);
  // a word of three letters is never guessed at: one wrong letter would be another word
  assert.deepEqual(ids(searchModels(MODELS, 'kim')), ['moonshot/kimi-k2']);
  assert.deepEqual(ids(searchModels(MODELS, 'ops')), []);
  // too far off stays out
  assert.deepEqual(ids(searchModels(MODELS, 'sxxnnet')), []);
  assert.deepEqual(ids(searchModels(MODELS, 'sonnetxxx')), []);
});

test('the better fit comes first: a word start, then inside a word, then a typo', () => {
  const list = [m('a', '1', 'Mega kimi'), m('a', '2', 'Kimi'), m('a', '3', 'Kimmi')];
  assert.deepEqual(ids(searchModels(list, 'kimi')), ['2', '1', '3']);
});

test('the agent order breaks a tie', () => {
  const list = [m('a', '1', 'Model B'), m('a', '2', 'Model A')];
  assert.deepEqual(ids(searchModels(list, 'model')), ['1', '2']);
});

test('a page of a long list is a fixed size', () => {
  assert.equal(PAGE, 40);
});

test('saved favorites load as well-formed distinct keys only; anything else is dropped', async () => {
  const { loadPrefs } = await import('../src/store/types.ts');
  const { favoriteKey, favoritesOf } = await import('../src/harness/modelSearch.ts');
  const ok = favoriteKey('codex', 'gpt');
  assert.deepEqual(loadPrefs({ modelFavorites: [ok, ok, 'no-separator', 7, favoriteKey('acp:opencode', 'a/b')] }).modelFavorites, [
    ok,
    favoriteKey('opencode', 'a/b'),
  ]);
  assert.deepEqual(loadPrefs({}).modelFavorites, []);
  assert.deepEqual(favoritesOf('nope'), []);
});
