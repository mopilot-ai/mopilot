// Worktree cleanup in main: what deleting each worktree would lose, which are never deleted, and the checks made again before one goes, over real repositories under a temporary home and root.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const git = require('../electron/platform/git.cjs');
const { createCleanup } = require('../electron/platform/worktreeCleanup.cjs');
const { localChanges } = require('../electron/platform/worktreePrune.cjs');

function project(t: any) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wtclean-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => home);
  const repo = path.join(home, 'src', 'demo');
  fs.mkdirSync(repo, { recursive: true });
  const at = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd }).toString();
  at(repo, 'init', '--quiet', '--initial-branch=trunk');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a');
  fs.writeFileSync(path.join(repo, '.gitignore'), '.env\nnode_modules/\ndata dir/\n');
  at(repo, 'add', '.');
  at(repo, 'commit', '--quiet', '-m', 'first');
  const root = path.join(home, 'trees');
  let open: string[] | null = [];
  /** Main's IPC, with `open` as the chats' folders. */
  const handlers: Record<string, (...args: any[]) => any> = {};
  git.setChatFolders(async () => open);
  t.after(() => git.setChatFolders(null));
  git.register({ handle: (name: string, fn: any) => (handlers[name] = fn) });
  const call = (name: string, ...args: any[]) => handlers[`git:worktreeCleanup${name}`]({}, ...args);
  const add = async () => {
    const r = await git.worktreeAdd(repo, { root });
    assert.ok(r.ok, r.error);
    return r.worktree as string;
  };
  return {
    home,
    repo,
    root,
    at,
    add,
    call,
    list: (seen: unknown = []) => call('List', root, seen),
    read: (p: string, seen: unknown = []) => call('Read', root, p, seen),
    /** Remove, confirming everything it would lose now when `anyway`. */
    remove: async (p: string, anyway = false) => {
      const keys = anyway ? ((await call('Read', root, p, []))?.keys ?? []) : [];
      return call('Remove', root, p, keys, []);
    },
    chats: (dirs: string[] | null) => (open = dirs),
  };
}
const kinds = (row: any) => row.losses.map((l: any) => l.kind);

test('git status is split into changed files and the ignored ones that are not rebuilt', () => {
  const r = localChanges(' M a\0?? b\0R  new\0old\0!! .env\0!! node_modules\0!! web/dist/\0!! data dir/\0');
  assert.deepEqual(r, { changed: ['a', 'b', 'new'], ignored: ['.env', 'data dir'], rebuilt: ['web/dist'] });
});

test('a clean worktree is listed with nothing to lose and deleted, keeping its branch', async (t) => {
  const p = project(t);
  const wt = await p.add();
  fs.mkdirSync(path.join(wt, 'node_modules', 'x'), { recursive: true });
  const [row] = await p.list();
  assert.equal(row.path, wt);
  assert.equal(row.blocker, null);
  assert.deepEqual(row.losses, []);
  assert.ok(row.bytes > 0);
  assert.equal(row.truncated, false);
  assert.equal((await p.read(wt)).stamp, row.stamp);
  assert.equal(await p.remove(wt), 'removed');
  assert.equal(fs.existsSync(path.dirname(wt)), false);
  assert.match(p.at(p.repo, 'branch', '--list', row.branch), /\S/);
  assert.equal(await p.remove(wt), 'gone');
  assert.equal(await p.read(wt), null);
});

test('local work is named, changes the stamp, and goes only with anyway', async (t) => {
  const p = project(t);
  const wt = await p.add();
  const clean = (await p.read(wt)).stamp;
  fs.writeFileSync(path.join(wt, 'new.txt'), 'x');
  fs.writeFileSync(path.join(wt, 'a.txt'), 'changed');
  fs.writeFileSync(path.join(wt, '.env'), 'SECRET=1');
  // a repository committed or staged inside it, here only its entry in the index and an empty one
  execFileSync('git', ['init', '--quiet', 'web'], { cwd: wt });
  execFileSync('git', ['update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},web`], { cwd: wt });
  const row = await p.read(wt);
  assert.notEqual(row.stamp, clean);
  assert.deepEqual(row.losses, [{ kind: 'uncommitted', count: 3 }, { kind: 'ignored', count: 1, names: ['.env'] }, { kind: 'submodules' }]);
  assert.equal(await p.remove(wt), 'changed');
  // only the keys that were shown confirm anything
  assert.equal(await p.call('Remove', p.root, wt, true, []), 'changed');
  assert.equal(await p.call('Remove', p.root, wt, row.keys.slice(1), []), 'changed');
  assert.equal(fs.existsSync(wt), true);
  assert.equal(await p.remove(wt, true), 'removed');
  assert.equal(fs.existsSync(wt), false);
});

test('an ignored file that vanishes mid-measure costs the loss nothing, not a thrown error', async (t) => {
  const p = project(t);
  const wt = await p.add();
  fs.writeFileSync(path.join(wt, '.env'), 'SECRET=1');
  const real = fs.lstatSync;
  let asked = 0;
  t.mock.method(fs, 'lstatSync', (at: string, ...rest: unknown[]) => {
    if (at.endsWith(path.join(wt, '.env')) && asked++ === 0) {
      const error = new Error('ENOENT: no such file or directory') as NodeJS.ErrnoException;
      error.code = 'ENOENT';
      throw error;
    }
    return real.call(fs, at, ...rest);
  });
  const row = await p.read(wt);
  assert.deepEqual(row.losses, [{ kind: 'ignored', count: 1, names: ['.env'] }]);
});

test('commits only a detached HEAD holds are a loss; a branch keeps its own; an operation under way is one too', async (t) => {
  const p = project(t);
  const wt = await p.add();
  fs.writeFileSync(path.join(wt, 'b.txt'), 'b');
  p.at(wt, 'add', '.');
  p.at(wt, 'commit', '--quiet', '-m', 'on the branch');
  assert.deepEqual((await p.read(wt)).losses, []);
  p.at(wt, 'checkout', '--quiet', '--detach');
  // detached at a commit its branch still holds
  assert.deepEqual((await p.read(wt)).losses, []);
  p.at(wt, 'commit', '--quiet', '--allow-empty', '-m', 'alone');
  assert.deepEqual((await p.read(wt)).losses, [{ kind: 'detached', count: 1 }]);
  assert.equal((await p.list())[0].branch, 'HEAD');
  const merge = path.resolve(wt, p.at(wt, 'rev-parse', '--git-path', 'MERGE_HEAD').trim());
  fs.writeFileSync(merge, p.at(wt, 'rev-parse', 'HEAD'));
  assert.deepEqual(kinds(await p.read(wt)), ['detached', 'operation']);
});

test('a worktree a chat works in, a locked one and an unknown set of chats are never deleted, even with anyway', async (t) => {
  const p = project(t);
  const wt = await p.add();
  p.chats([path.join(wt, 'sub')]);
  assert.equal((await p.read(wt)).blocker, 'inUse');
  assert.equal(await p.remove(wt, true), 'inUse');
  p.chats(null);
  assert.equal(await p.remove(wt, true), 'unknownChats');
  git.setChatFolders(async () => {
    throw new Error('records unreadable');
  });
  assert.equal((await p.list())[0].blocker, 'unknownChats');
  git.setChatFolders(null);
  assert.equal((await p.read(wt)).blocker, 'unknownChats');
  git.setChatFolders(async () => []);
  p.at(p.repo, 'worktree', 'lock', wt);
  assert.equal((await p.read(wt)).blocker, 'locked');
  assert.equal(await p.remove(wt, true), 'locked');
  assert.equal(fs.existsSync(wt), true);
});

test('folders MoPilot did not make are never deleted: no marker, a clone put beside a worktree, another project', async (t) => {
  const p = project(t);
  const wt = await p.add();
  // made by hand under the root
  const hand = path.join(p.root, 'hand', 'demo');
  p.at(p.repo, 'worktree', 'add', '--quiet', '-b', 'hand', hand);
  // a clone put into a holder of ours
  const clone = path.join(path.dirname(wt), 'clone');
  p.at(p.home, 'clone', '--quiet', p.repo, clone);
  // another repository's worktree put into a holder of ours
  const other = path.join(p.home, 'src', 'other');
  p.at(p.home, 'clone', '--quiet', p.repo, other);
  const stray = path.join(path.dirname(wt), 'stray');
  p.at(other, 'worktree', 'add', '--quiet', '-b', 'stray', stray);
  const rows = await p.list();
  const of = (dir: string) => rows.find((r: any) => r.path === dir);
  assert.equal(of(wt).blocker, null);
  for (const dir of [hand, clone, stray]) {
    assert.equal(of(dir).blocker, 'foreign', dir);
    assert.deepEqual(of(dir).losses, []);
    assert.equal(await p.remove(dir, true), 'foreign');
    assert.equal(fs.existsSync(dir), true);
  }
  // a folder outside the root is not ours to name either
  assert.equal(await p.remove(p.repo, true), 'foreign');
  // bad calls delete nothing
  assert.equal(await p.call('Remove', p.root, 'relative', [], []), 'foreign');
  assert.equal(await p.call('Read', p.root, 7, []), null);
  assert.equal(await p.call('Remove', 'not/full', wt, [], []), 'foreign');
  assert.deepEqual(await p.call('List', 'not/full', []), []);
  assert.equal(await p.call('Read', 'not/full', wt, []), null);
});

test('a worktree of the same project added by hand beside ours, or a copy of a whole holder, is not ours', async (t) => {
  const p = project(t);
  const wt = await p.add();
  const mine = path.join(path.dirname(wt), 'mine');
  p.at(p.repo, 'worktree', 'add', '--quiet', '-b', 'mine', mine);
  const copy = path.join(p.root, 'copy');
  fs.cpSync(path.dirname(wt), copy, { recursive: true, verbatimSymlinks: true });
  fs.rmSync(path.join(copy, 'mine'), { recursive: true, force: true });
  for (const dir of [mine, path.join(copy, 'demo')]) {
    assert.equal((await p.read(dir)).blocker, 'foreign', dir);
    assert.equal(await p.remove(dir, true), 'foreign');
    assert.equal(fs.existsSync(dir), true);
  }
  assert.equal((await p.read(wt)).blocker, null);
});

test('anything written after the confirm changes the stamp, and a path that was not shown is never deleted', async (t) => {
  const p = project(t);
  const wt = await p.add();
  p.at(p.repo, 'config', 'status.showUntrackedFiles', 'no');
  const write = (f: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(wt, f)), { recursive: true });
    fs.writeFileSync(path.join(wt, f), text);
  };
  write('scratch/1', 'one');
  write('data dir/kept', 'k');
  p.at(wt, 'mv', 'a.txt', 'b.txt');
  const first = await p.read(wt);
  assert.deepEqual(first.losses, [
    { kind: 'uncommitted', count: 2 },
    { kind: 'ignored', count: 1, names: ['data dir'] },
  ]);
  const changes = [() => write('scratch/1', 'one more'), () => write('data dir/new', 'n'), () => write('b.txt', 'edited')];
  let last = first.stamp;
  for (const change of changes) {
    change();
    const next = (await p.read(wt)).stamp;
    assert.notEqual(next, last);
    last = next;
  }
  // what was shown may be deleted even if written to since; a new path may not
  write('scratch/2', 'two');
  assert.equal(await p.call('Remove', p.root, wt, first.keys, []), 'changed');
  assert.equal(fs.existsSync(path.join(wt, 'scratch/2')), true);
  fs.rmSync(path.join(wt, 'scratch/2'));
  assert.equal(await p.call('Remove', p.root, wt, first.keys, []), 'removed');
});

test('a chat only the window knows keeps its worktree, and a window that cannot list its chats deletes nothing', async (t) => {
  const p = project(t);
  const wt = await p.add();
  assert.equal((await p.read(wt, [wt, 7, 'relative'])).blocker, 'inUse');
  assert.equal((await p.read(wt, null)).blocker, 'unknownChats');
  assert.equal((await p.list(null))[0].blocker, 'unknownChats');
  assert.equal(await p.call('Remove', p.root, wt, [], [wt]), 'inUse');
  assert.equal(await p.call('Remove', p.root, wt, [], null), 'unknownChats');
  assert.equal(fs.existsSync(wt), true);
});

test('a script a signal ends did not succeed', { skip: process.platform === 'win32' }, async (t) => {
  const { home } = project(t);
  const { runScript } = require('../electron/platform/envScripts.cjs');
  assert.notEqual((await runScript(home, 'kill -9 $$')).exitCode, 0);
});

test('a worktree whose project is gone, or whose records git cannot read, is deleted as files, only with anyway', async (t) => {
  const p = project(t);
  const broken = await p.add();
  const orphan = await p.add();
  fs.rmSync(path.join(p.repo, '.git', 'worktrees', 'demo'), { recursive: true, force: true });
  const rows = await p.list();
  const unread = rows.find((r: any) => r.losses.some((l: any) => l.kind === 'unreadable'));
  assert.ok(unread);
  assert.equal(await p.remove(unread.path), 'changed');
  assert.equal(await p.remove(unread.path, true), 'removed');
  assert.equal(fs.existsSync(unread.path), false);
  const left = [broken, orphan].find((d) => d !== unread.path)!;
  fs.rmSync(p.repo, { recursive: true, force: true });
  assert.deepEqual(kinds(await p.read(left)), ['repoMissing']);
  assert.equal(await p.remove(left), 'changed');
  assert.equal(await p.remove(left, true), 'removed');
  assert.equal(fs.existsSync(path.dirname(left)), false);
});

test('a removal git refuses is reported, and one that cannot be finished as files too', async (t) => {
  const p = project(t);
  const wt = await p.add();
  const listed = [{ path: wt, repo: p.repo, branch: 'b', createdAt: 0 }];
  const run = require('../electron/platform/gitRun.cjs').git;
  const cleanup = (over: any) =>
    createCleanup({
      list: async () => listed,
      git: run,
      remove: async () => false,
      adopted: () => null,
      chatFolders: async () => [],
      canonical: (x: string) => x,
      sizeOf: async () => ({ bytes: 1, truncated: false }),
      ...over,
    });
  // nothing is wrong with it: git's refusal stands and its files stay
  assert.equal(await cleanup({}).remove(p.root, wt, [], []), 'failed');
  assert.equal(fs.existsSync(wt), true);
  assert.equal(await cleanup({ adopted: () => ({}) }).remove(p.root, wt, [], []), 'foreign');
  // the project can't be read by git: the .git file's own words say whose it is, and its status is unreadable
  const dumb = cleanup({ git: async () => ({ ok: false, stdout: '' }) });
  assert.deepEqual(kinds(await dumb.read(p.root, wt, [])), ['unreadable']);
  // a detached HEAD whose commits can't be counted
  const uncounted = cleanup({
    git: async (args: string[], cwd: string) =>
      args[0] === 'symbolic-ref' || args[0] === 'rev-list' ? { ok: false, stdout: '' } : run(args, cwd),
  });
  assert.deepEqual(kinds(await uncounted.read(p.root, wt, [])), ['unreadable']);
  const rmMock = t.mock.method(fs.promises, 'rm', async () => {
    throw new Error('held');
  });
  assert.equal(await dumb.remove(p.root, wt, ['unreadable'], []), 'failed');
  // git takes the checkout back for real (unreadable project), but the holder folder it tries next is still not ours to drop
  rmMock.mock.restore();
  assert.equal(await dumb.remove(p.root, wt, ['unreadable'], []), 'failed');
  assert.equal(fs.existsSync(wt), false);
});

test("a .git file that is not a worktree's gitdir pointer is not ours; a project whose common dir git cannot place it under is not either", async (t) => {
  const p = project(t);
  const wt = await p.add();
  const listed = [{ path: wt, repo: p.repo, branch: 'b', createdAt: 0 }];
  const run = require('../electron/platform/gitRun.cjs').git;
  const cleanup = (over: any) =>
    createCleanup({
      list: async () => listed,
      git: run,
      remove: async () => false,
      adopted: () => null,
      chatFolders: async () => [],
      canonical: (x: string) => x,
      sizeOf: async () => ({ bytes: 1, truncated: false }),
      ...over,
    });
  const gitFile = path.join(wt, '.git');
  const original = fs.readFileSync(gitFile, 'utf8');
  fs.writeFileSync(gitFile, 'not a gitdir pointer\n');
  assert.equal((await cleanup({}).read(p.root, wt, [])).blocker, 'foreign');
  fs.writeFileSync(gitFile, original);
  // the project's own git says a common dir that doesn't hold this checkout's admin folder: not ours
  const elsewhere = cleanup({
    git: async (args: string[], cwd: string) =>
      args[0] === 'rev-parse' && args[1] === '--git-common-dir' ? { ok: true, stdout: '/elsewhere/.git\n', stderr: '' } : run(args, cwd),
  });
  assert.equal((await elsewhere.read(p.root, wt, [])).blocker, 'foreign');
});
