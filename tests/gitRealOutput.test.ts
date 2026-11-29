// The blame and history parsers read what a real git prints: a repository made here, with a merge, CRLF and no final newline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseBlame } from '../src/lib/gitBlame.ts';
import { LOG_ARGS, layoutGraph, parseLog } from '../src/lib/commitGraph.ts';

function repo(t: any) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-real-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', '-c', 'commit.gpgsign=false', ...args], {
      cwd: dir,
      encoding: 'utf8',
    });
  git('init', '-q', '-b', 'main');
  return { dir, git };
}

test('blame of a real file: each line its commit, uncommitted lines named, CRLF and no final newline kept apart', (t) => {
  const { dir, git } = repo(t);
  fs.writeFileSync(path.join(dir, 'f.txt'), 'one\r\ntwo\n');
  git('add', '.');
  git('commit', '-q', '-m', 'First');
  fs.writeFileSync(path.join(dir, 'f.txt'), 'one\r\ntwo\nthree');
  const lines = parseBlame(git('blame', '--porcelain', '--', 'f.txt'));
  assert.equal(lines.length, 3);
  assert.equal(lines[0].author, 'Ada');
  assert.equal(lines[0].summary, 'First');
  assert.deepEqual(lines[1], lines[0], 'one commit, named once, applies to both its lines');
  assert.equal(lines[2].uncommitted, true);
});

test('the log of a real repository with a merge parses and lays out its two lanes', (t) => {
  const { dir, git } = repo(t);
  const commit = (file: string, msg: string) => {
    fs.writeFileSync(path.join(dir, file), msg);
    git('add', '.');
    git('commit', '-q', '-m', msg);
  };
  commit('a', 'base');
  git('checkout', '-q', '-b', 'feature');
  commit('b', 'feature work');
  git('checkout', '-q', 'main');
  commit('c', 'main work');
  git('merge', '-q', '--no-ff', '-m', 'Merge feature', 'feature');
  const log = parseLog(git(...LOG_ARGS(10)));
  // topological order: the merge first, the base last, the two branches' commits between in either order
  assert.equal(log[0].subject, 'Merge feature');
  assert.equal(log.at(-1)!.subject, 'base');
  assert.deepEqual(
    log
      .slice(1, 3)
      .map((c) => c.subject)
      .sort(),
    ['feature work', 'main work'],
  );
  assert.equal(log[0].parents.length, 2);
  assert.ok(log[0].refs.includes('main'));
  const rows = layoutGraph(log);
  assert.equal(Math.max(...rows.map((r) => r.lane)), 1, 'two lanes');
  assert.deepEqual(rows.at(-1)!.joining, [1], 'the side lane joins the base it started from');
});
