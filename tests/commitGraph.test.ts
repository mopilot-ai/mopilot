// The Changes pane's history: git log records parsed, and graph lanes for linear history, branches and merges.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOG_ARGS, layoutGraph, parseLog, type LogCommit } from '../src/lib/commitGraph.ts';

const sha = (c: string) => c.repeat(40);
const record = (s: string, parents: string, refs = '', subject = 'msg') => `${s}\0${parents}\0Ada\x001700000000\0${refs}\0${subject}\0\n`;
const c = (id: string, parents: string[]): LogCommit => ({ sha: id, parents, author: '', time: 0, subject: id, refs: [] });

test('log records parse with parents, refs and times; malformed ones are skipped', () => {
  assert.deepEqual(LOG_ARGS(5).slice(0, 2), ['log', '--max-count=5']);
  const out = [
    record(sha('a'), `${sha('b')} ${sha('c')}`, 'HEAD -> main, origin/main, tag: v1', 'Merge'),
    record(sha('b'), ''),
    'not-a-sha\0\0\0\0\0x\0\n',
    // a cut-off record (fewer fields than a commit has) is not read
    `${sha('c')}\0\0`,
  ].join('');
  const log = parseLog(out);
  assert.equal(log.length, 2);
  assert.deepEqual(log[0], {
    sha: sha('a'),
    parents: [sha('b'), sha('c')],
    author: 'Ada',
    time: 1_700_000_000_000,
    subject: 'Merge',
    refs: ['main', 'origin/main', 'tag: v1'],
  });
  assert.deepEqual(log[1].parents, []);
  assert.deepEqual(log[1].refs, []);
  // a subject may hold any character but NUL, the record separator of the old format included
  assert.equal(parseLog(record(sha('d'), '', '', 'odd \x1e subject'))[0].subject, 'odd \x1e subject');
  assert.deepEqual(parseLog(`${sha('e')}\0\0\0x\0\0\0`), [{ sha: sha('e'), parents: [], author: '', time: 0, subject: '', refs: [] }]);
});

test('linear history stays in one lane', () => {
  const rows = layoutGraph([c('3', ['2']), c('2', ['1']), c('1', [])]);
  assert.deepEqual(
    rows.map((r) => [r.lane, r.through, r.parentLanes]),
    [
      [0, [], [0]],
      [0, [], [0]],
      [0, [], []],
    ],
  );
});

test('a merge opens a lane for its second parent, which joins the shared base where it starts', () => {
  // M merges F (feature) into 2; both come from 1
  const rows = layoutGraph([c('M', ['2', 'F']), c('F', ['1']), c('2', ['1']), c('1', [])]);
  assert.deepEqual(
    rows.map((r) => [r.sha, r.lane, r.through, r.joining, r.parentLanes]),
    [
      ['M', 0, [], [], [0, 1]],
      ['F', 1, [0], [], [1]],
      ['2', 0, [1], [], [0]],
      ['1', 0, [], [1], []],
    ],
  );
});

test('a second parent already waited for reuses its lane; a root frees its lane for the next tip', () => {
  const rows = layoutGraph([c('X', ['1']), c('Y', ['2', '1']), c('1', []), c('2', [])]);
  assert.deepEqual(
    rows.map((r) => [r.sha, r.lane, r.parentLanes]),
    [
      ['X', 0, [0]],
      ['Y', 1, [1, 0]],
      ['1', 0, []],
      ['2', 1, []],
    ],
  );
  // a lane freed in the middle is taken by the next new commit rather than growing the graph
  const freed = layoutGraph([c('A', ['r']), c('B', ['s']), c('r', []), c('C', ['s']), c('s', [])]);
  assert.deepEqual(
    freed.map((r) => [r.sha, r.lane]),
    [
      ['A', 0],
      ['B', 1],
      ['r', 0],
      ['C', 0],
      ['s', 0],
    ],
  );
});

test('two lanes waiting for one commit join at it, and a further parent opens a lane past the busy ones', () => {
  // B waits for x in lane 1; M takes free lane 0, its first parent x continues there, and y opens lane 2
  const rows = layoutGraph([c('A', ['r']), c('B', ['x']), c('r', []), c('M', ['x', 'y']), c('x', []), c('y', [])]);
  assert.deepEqual(
    rows.map((r) => [r.sha, r.lane, r.through, r.parentLanes]),
    [
      ['A', 0, [], [0]],
      ['B', 1, [0], [1]],
      ['r', 0, [1], []],
      ['M', 0, [1], [0, 2]],
      ['x', 0, [2], []],
      ['y', 2, [], []],
    ],
  );
});
