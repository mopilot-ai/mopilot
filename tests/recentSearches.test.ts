// The palette's recent searches (src/lib/recentSearches.ts): the last eight, newest first, each removable, kept across windows in localStorage.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { act, createElement as h } from 'react';
import { render } from './support/shell-chrome-kit.ts';

const { recentSearches, rememberSearch, forgetSearch, resetRecentSearches, useRecentSearches, RECENT_MAX } = await import(
  '../src/lib/recentSearches.ts'
);

beforeEach(() => {
  localStorage.clear();
  resetRecentSearches();
});

test('keeps the last eight, newest first, a repeat moving to the top whatever its case', () => {
  for (let i = 1; i <= 10; i++) rememberSearch(`query ${i}`);
  assert.equal(recentSearches().length, RECENT_MAX);
  assert.deepEqual(recentSearches().slice(0, 2), ['query 10', 'query 9']);
  rememberSearch('QUERY 5');
  assert.deepEqual(recentSearches().slice(0, 2), ['QUERY 5', 'query 10']);
  assert.equal(recentSearches().filter((q) => q.toLowerCase() === 'query 5').length, 1);
  assert.deepEqual(JSON.parse(localStorage.getItem('mopilot.recentSearches')!), [...recentSearches()]);
});

test('an action search, a one-letter query and an empty one are not remembered', () => {
  for (const q of ['', '   ', 'a', '> pin', '  >theme']) rememberSearch(q);
  assert.deepEqual([...recentSearches()], []);
  rememberSearch('  fix login  ');
  assert.deepEqual([...recentSearches()], ['fix login']);
});

test('a search is forgotten on its own, and the last one leaves an empty list', () => {
  rememberSearch('one');
  rememberSearch('two');
  forgetSearch('one');
  assert.deepEqual([...recentSearches()], ['two']);
  forgetSearch('two');
  assert.deepEqual([...recentSearches()], []);
  assert.equal(localStorage.getItem('mopilot.recentSearches'), '[]');
});

test('another window starting later reads what was saved; a damaged or blocked store starts empty', () => {
  localStorage.setItem(
    'mopilot.recentSearches',
    JSON.stringify(['saved', 3, '  ', 'x'.repeat(3), ...'abcdefghij'.split('').map((c) => c + c)]),
  );
  resetRecentSearches();
  assert.equal(recentSearches().length, RECENT_MAX);
  assert.equal(recentSearches()[0], 'saved');
  localStorage.setItem('mopilot.recentSearches', '{"not":"a list"}');
  resetRecentSearches();
  assert.deepEqual([...recentSearches()], []);
  localStorage.setItem('mopilot.recentSearches', 'not json');
  resetRecentSearches();
  assert.deepEqual([...recentSearches()], []);
  // a store that takes nothing (assigning to localStorage.setItem would only save an item of that name)
  const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
  let refused = 0;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => null,
      setItem: () => {
        refused += 1;
        throw new Error('blocked');
      },
    },
  });
  try {
    resetRecentSearches();
    rememberSearch('still here');
    assert.deepEqual([refused, ...recentSearches()], [1, 'still here'], 'the list still serves this window');
  } finally {
    Object.defineProperty(globalThis, 'localStorage', real);
  }
});

test('a view follows the list as searches come and go', async () => {
  const seen: string[][] = [];
  function View() {
    seen.push([...useRecentSearches()]);
    return null;
  }
  const { unmount } = await render(h(View));
  await act(async () => rememberSearch('first'));
  await act(async () => forgetSearch('first'));
  assert.deepEqual(seen.at(0), []);
  assert.ok(seen.some((s) => s[0] === 'first'));
  assert.deepEqual(seen.at(-1), []);
  await unmount();
});
