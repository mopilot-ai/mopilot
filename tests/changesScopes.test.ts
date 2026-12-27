// Which scope a Changes pane opens with and what it is called (src/lib/changesScopes.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openingScope, refName, rememberedScopes, scopeLabel } from '../src/lib/changesScopes.ts';

test('each scope has its name', () => {
  assert.equal(scopeLabel('turn'), 'Last Turn');
  assert.equal(scopeLabel('branch'), 'Branch');
  assert.equal(scopeLabel('commit:0123456789abcdef'), 'Commit 0123456');
  assert.equal(scopeLabel('compare:refs/remotes/origin/main'), 'vs origin/main');
  assert.equal(refName('refs/heads/a/b'), 'a/b');
});

test('the project’s own scope wins over the last one anywhere; a caller’s request and "last turn only" win over both', () => {
  const compare = 'compare:refs/heads/dev';
  assert.equal(openingScope({}, {}, compare, true, true), compare);
  assert.equal(openingScope({ scope: 'uncommitted' }, {}, compare, true, true), 'uncommitted');
  assert.equal(openingScope({ turnId: 't' }, {}, compare, true, true), 'turn');
  assert.equal(openingScope({}, { changesLastTurnOnly: true }, compare, true, true), 'turn');
  assert.equal(openingScope({}, { changesScope: 'branch' }, 'uncommitted', true, true), 'uncommitted');
  assert.equal(openingScope({}, { changesScope: 'uncommitted' }, undefined, true, true), 'uncommitted');
  assert.equal(openingScope({}, {}, 'commit:abc', true, true), 'branch', 'a commit is never kept');
  assert.equal(openingScope({ scope: 'turn' }, {}, undefined, true, false), 'uncommitted');
  assert.equal(openingScope({ scope: 'commit:abc' }, { changesLastTurnOnly: true }, compare, true, true), 'commit:abc');
});

test('what is kept holds each project once, the newest last, and drops the oldest past its bound', () => {
  assert.deepEqual(rememberedScopes(undefined, 'a', 'branch'), { a: 'branch' });
  assert.deepEqual(Object.keys(rememberedScopes({ a: 'branch', b: 'turn' }, 'a', 'turn')), ['b', 'a']);
  const full = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`p${i}`, 'branch']));
  const next = rememberedScopes(full, 'new', 'turn');
  assert.equal(Object.keys(next).length, 200);
  assert.equal(next.p0, undefined);
  assert.equal(next.new, 'turn');
});
