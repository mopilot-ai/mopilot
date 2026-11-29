// The Files pane's blame gutter: porcelain parsed per line, commits reused across lines, uncommitted lines named.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blameAge, blameLabel, parseBlame } from '../src/lib/gitBlame.ts';

const A = 'a'.repeat(40);
const Z = '0'.repeat(40);
const porcelain = [
  `${A} 1 1 2`,
  'author Ada',
  'author-mail <ada@example.com>',
  'author-time 1700000000',
  'summary First commit',
  'filename f.ts',
  '\tline one',
  `${A} 2 2`,
  '\tline two',
  `${Z} 3 3 1`,
  'author Not Committed Yet',
  'author-time 1700000100',
  'summary Version of f.ts from f.ts',
  '\tline three',
  'stray text before any header',
].join('\n');

test('each line gets its commit, and a commit named once applies to all its lines', () => {
  const lines = parseBlame(porcelain);
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[0], { sha: A, author: 'Ada', time: 1_700_000_000_000, summary: 'First commit', uncommitted: false });
  assert.deepEqual(lines[1], lines[0]);
  assert.equal(lines[2].uncommitted, true);
  assert.deepEqual(parseBlame('junk\n\tno header'), []);
});

test('labels and ages read as the gutter shows them', () => {
  const [first, , third] = parseBlame(porcelain);
  assert.equal(blameLabel(first), 'aaaaaaa Ada');
  assert.equal(blameLabel(third), 'Not committed yet');
  assert.equal(blameLabel(undefined), '');
  const now = 1_700_000_000_000;
  assert.equal(blameAge(now, now), 'now');
  assert.equal(blameAge(now + 5_000, now), 'now', 'a clock ahead is never negative');
  assert.equal(blameAge(now - 120_000, now), '2m');
  assert.equal(blameAge(now - 3 * 3_600_000, now), '3h');
  assert.equal(blameAge(now - 2 * 86_400_000, now), '2d');
  assert.equal(blameAge(now - 14 * 86_400_000, now), '2w');
  assert.equal(blameAge(now - 65 * 86_400_000, now), '2mo');
  assert.equal(blameAge(now - 800 * 86_400_000, now), '2y');
  assert.match(blameAge(Date.now() - 61_000), /^1m$/);
});
