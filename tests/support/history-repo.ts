// A small repository made by a test for the Changes pane's history reads: a base on main, a feature branch with a merge of another branch, and a git runner over it.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function git(cwd: string, ...args: string[]) {
  const r = spawnSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=t', '-c', 'init.defaultBranch=main', ...args], {
    cwd,
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

/** The runner the shared reads take, over `dir`. */
export const runnerOf = (dir: string) => async (args: string[]) => {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  return { ok: r.status === 0, stdout: r.stdout, stderr: r.stderr, code: r.status ?? 1 };
};

export function commit(dir: string, file: string, text: string, message: string) {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', message);
  return git(dir, 'rev-parse', 'HEAD').trim();
}

/** `main` holds two commits; `feature` (checked out) adds one, merges `side` and leaves an untracked file. */
export function historyRepo(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q');
  const first = commit(dir, 'a.txt', '1\n', 'first commit');
  const second = commit(dir, 'b.txt', 'b\n', 'second on main');
  git(dir, 'checkout', '-qb', 'side');
  commit(dir, 'side.txt', 's\n', 'side work');
  git(dir, 'checkout', '-q', 'main');
  git(dir, 'checkout', '-qb', 'feature');
  const own = commit(dir, 'a.txt', '1\n2\n', 'add a line\n\nwith a body');
  git(dir, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side');
  const merge = git(dir, 'rev-parse', 'HEAD').trim();
  fs.writeFileSync(path.join(dir, 'loose.txt'), 'new\n');
  return { first, second, own, merge };
}
