// A file's last commits (files/fileHistory.ts), over a real repository: renames followed with each commit's path, and what git says when there is no history.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installNativeStub } from './support/ports/native.ts';

installNativeStub({
  git: {
    run: async (cwd: string, args: string[]) => {
      try {
        return { ok: true, code: 0, stdout: execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }), stderr: '' };
      } catch (error: any) {
        return { ok: false, code: error.status, stdout: '', stderr: String(error.stderr) };
      }
    },
  },
});
const { readHistory, parseHistory } = await import('../src/components/panels/files/fileHistory.ts');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mopilot-history-'));
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Ana', '-c', 'user.email=a@example.com', '-c', 'commit.gpgsign=false', ...args], {
    cwd: dir,
    stdio: 'pipe',
  });

test('the commits of a file newest first, across a rename, and none before the first commit', async () => {
  assert.deepEqual(await readHistory(path.join(dir, 'a.txt')), { error: 'Not in a git repository' });
  git('init', '-q');
  assert.deepEqual(await readHistory(path.join(dir, 'a.txt')), { commits: [] });
  fs.mkdirSync(path.join(dir, 'sub'));
  fs.writeFileSync(path.join(dir, 'sub/old.txt'), 'one\ntwo\nthree\n');
  git('add', '.');
  git('commit', '-qm', 'Add it');
  git('mv', 'sub/old.txt', 'sub/new.txt');
  git('commit', '-qm', 'Rename it');
  const history = await readHistory(path.join(dir, 'sub/new.txt'));
  assert.ok('commits' in history);
  assert.deepEqual(
    history.commits.map((c) => [c.subject, c.author, c.path]),
    [
      ['Rename it', 'Ana', 'sub/new.txt'],
      ['Add it', 'Ana', 'sub/old.txt'],
    ],
  );
  assert.match(history.commits[0].sha, /^[0-9a-f]{40}$/);
  assert.ok(history.commits[0].time > 1e12);
  assert.deepEqual(await readHistory(path.join(dir, 'untracked.txt')), { commits: [] });
  assert.deepEqual(parseHistory('\x1eonlyhead\n'), []);
});

test('a name that is not ASCII, or holds quotes, is the path git really holds', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-history-'));
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=Ana', ...args], { cwd: dir, stdio: 'pipe' });
  git('init', '-q');
  fs.writeFileSync(path.join(dir, '\u7b14\u8bb0.md'), 'a\n');
  git('add', '.');
  git('commit', '-qm', 'one');
  git('mv', '\u7b14\u8bb0.md', 'n "q".md');
  git('commit', '-qm', 'two');
  const history = await readHistory(path.join(dir, 'n "q".md'));
  assert.deepEqual('commits' in history && history.commits.map((c) => [c.subject, c.path]), [
    ['two', 'n "q".md'],
    ['one', '\u7b14\u8bb0.md'],
  ]);
});
