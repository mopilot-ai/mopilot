// The remembered choice of a new branch per folder (src/lib/newBranchChoice.ts): kept across windows, bounded, and harmless when storage is unreadable or blocked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { newBranchChoice, rememberNewBranch, resetNewBranchChoices } from '../src/lib/newBranchChoice.ts';

const KEY = 'mopilot.newBranchChoice';

test('a folder has no choice until one is made, and keeps the last one', () => {
  localStorage.clear();
  resetNewBranchChoices();
  assert.equal(newBranchChoice('/a'), null);
  rememberNewBranch('/a', false);
  rememberNewBranch('/b', true);
  resetNewBranchChoices();
  assert.deepEqual([newBranchChoice('/a'), newBranchChoice('/b'), newBranchChoice('/c')], [false, true, null]);
  rememberNewBranch('/a', true);
  assert.equal(newBranchChoice('/a'), true);
});

test('fifty folders are kept, and the one ticked longest ago goes', () => {
  localStorage.clear();
  resetNewBranchChoices();
  for (let i = 0; i < 50; i++) rememberNewBranch(`/f${i}`, true);
  rememberNewBranch('/f0', false);
  rememberNewBranch('/new', false);
  assert.equal(newBranchChoice('/f0'), false);
  assert.equal(newBranchChoice('/f1'), null);
  assert.equal(JSON.parse(localStorage.getItem(KEY)!).length, 50);
});

test('storage that holds something else, or refuses a write, leaves the default and this window its choice', (t) => {
  const warned = t.mock.method(console, 'warn', () => undefined);
  localStorage.setItem(KEY, '{"a":');
  resetNewBranchChoices();
  assert.equal(newBranchChoice('/a'), null);
  localStorage.setItem(
    KEY,
    JSON.stringify([
      ['/a', 'yes'],
      [1, true],
      ['/b', true],
    ]),
  );
  resetNewBranchChoices();
  assert.deepEqual([newBranchChoice('/a'), newBranchChoice('/b')], [null, true]);
  localStorage.setItem(KEY, '{}');
  resetNewBranchChoices();
  assert.equal(newBranchChoice('/b'), null);
  t.mock.method(localStorage, 'setItem', () => {
    throw new Error('blocked');
  });
  rememberNewBranch('/a', false);
  assert.equal(newBranchChoice('/a'), false);
  assert.equal(warned.mock.callCount(), 2);
  resetNewBranchChoices();
});
