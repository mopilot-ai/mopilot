// The notes a user puts on a saved login (a name, paused): how a name is cleaned, how a change applies, and the keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_ACCOUNT_NAME, cleanAccountName, metaKey, patchedMeta } from '../shared/accountMeta.mjs';

test('a name is one trimmed line, cut at the longest allowed, and nothing for nothing', () => {
  assert.equal(cleanAccountName('  Work \n  laptop  '), 'Work laptop');
  assert.equal(cleanAccountName('x'.repeat(MAX_ACCOUNT_NAME + 10)), 'x'.repeat(MAX_ACCOUNT_NAME));
  assert.equal(cleanAccountName(`${'a'.repeat(MAX_ACCOUNT_NAME - 1)}   b`), 'a'.repeat(MAX_ACCOUNT_NAME - 1));
  assert.equal(cleanAccountName('   '), null);
  assert.equal(cleanAccountName(null), null);
  assert.equal(cleanAccountName(7), null);
});

test('a change sets a name or a pause and keeps the other; an entry that says nothing is dropped', () => {
  assert.deepEqual(patchedMeta(null, { name: ' Home ' }), { name: 'Home' });
  assert.deepEqual(patchedMeta({ name: 'Home' }, { paused: true }), { name: 'Home', paused: true });
  assert.deepEqual(patchedMeta({ name: 'Home', paused: true }, { name: '' }), { paused: true });
  assert.equal(patchedMeta({ name: 'Home', paused: true }, { name: null, paused: false }), null);
  assert.equal(patchedMeta({ paused: true }, { paused: 'yes' }), null);
  assert.equal(patchedMeta(undefined, {}), null);
  assert.deepEqual(patchedMeta({ name: 'Home' }, {}), { name: 'Home' });
});

test('a login is keyed by its harness and id without mixing them up', () => {
  assert.notEqual(metaKey('claude', 'a'), metaKey('codex', 'a'));
  assert.notEqual(metaKey('claude', 'a,b'), metaKey('claude', 'a'));
});
