// electron/platform/finishSteps.cjs against real repositories: the standing, a new branch whose name is taken, a push that is rejected and never forced, and a pull that only fast-forwards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync, execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { readState, startBranch, pushBranch, pullBranch } = require('../electron/platform/finishSteps.cjs');

const calls: string[][] = [];
const run = (cmd: string, args: string[], opts: { cwd: string }) =>
  new Promise<{ ok: boolean; stdout: string; stderr: string }>((resolve) => {
    calls.push([cmd, ...args]);
    execFile(cmd, args, { cwd: opts.cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (error, stdout, stderr) =>
      resolve({ ok: !error, stdout, stderr }),
    );
  });
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });

/** A bare remote with main, and two clones of it. */
function world() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'finish-steps-'));
  const remote = path.join(root, 'remote.git');
  execFileSync('git', ['init', '--bare', '-b', 'main', remote]);
  const seed = path.join(root, 'seed');
  execFileSync('git', ['clone', remote, seed], { stdio: 'ignore' });
  fs.writeFileSync(path.join(seed, 'a.txt'), '1\n');
  git(seed, 'add', '.');
  git(seed, 'commit', '-m', 'one');
  git(seed, 'branch', '-M', 'main');
  git(seed, 'push', '-u', 'origin', 'main');
  const a = path.join(root, 'a');
  const b = path.join(root, 'b');
  for (const dir of [a, b]) {
    execFileSync('git', ['clone', remote, dir], { stdio: 'ignore' });
    // the app's own merges need an author, as the user's git has one
    git(dir, 'config', 'user.name', 'T');
    git(dir, 'config', 'user.email', 't@t');
  }
  git(a, 'remote', 'set-head', 'origin', 'main');
  return { root, a, b, done: () => fs.rmSync(root, { recursive: true, force: true }) };
}
const commit = (dir: string, file: string, text: string) => {
  fs.writeFileSync(path.join(dir, file), text);
  git(dir, 'add', '.');
  git(dir, 'commit', '-m', `edit ${file}`);
};

test('the standing: default branch, upstream, ahead and behind, a remote or none; a detached head is no standing', async () => {
  const w = world();
  try {
    assert.deepEqual(await readState(run, w.a), {
      branch: 'main',
      defaultBranch: 'main',
      upstream: 'origin/main',
      ahead: 0,
      behind: 0,
      own: null,
      hasRemote: true,
    });
    commit(w.a, 'a.txt', '2\n');
    commit(w.b, 'b.txt', 'x\n');
    git(w.b, 'push');
    git(w.a, 'fetch');
    assert.deepEqual(await readState(run, w.a), {
      branch: 'main',
      defaultBranch: 'main',
      upstream: 'origin/main',
      ahead: 1,
      behind: 1,
      own: null,
      hasRemote: true,
    });
    git(w.a, 'switch', '-c', 'feat');
    const feat = await readState(run, w.a);
    assert.deepEqual([feat?.branch, feat?.upstream, feat?.defaultBranch, feat?.own], ['feat', null, 'main', 1]);
    // a branch made from the remote's default has no commit of its own until one is made
    git(w.a, 'switch', '--no-track', '-c', 'fresh', 'origin/main');
    assert.equal((await readState(run, w.a))?.own, 0);
    commit(w.a, 'c.txt', '3\n');
    assert.equal((await readState(run, w.a))?.own, 1);
    const uncounted = async (c: string, args: string[]) =>
      args.includes('--count') && !args.includes('--left-right') ? { ok: false, stdout: '', stderr: 'bad' } : run(c, args, { cwd: w.a });
    assert.equal((await readState(uncounted as any, w.a))?.own, null);
    // a repository made here and pushed has no origin/HEAD: its trunk is the main branch origin has
    git(w.a, 'symbolic-ref', '--delete', 'refs/remotes/origin/HEAD');
    const made = await readState(run, w.a);
    assert.deepEqual([made?.defaultBranch, made?.own], ['main', 1]);
    // a repository with no remote: trunk names stand in for origin's answer
    const alone = path.join(w.root, 'alone');
    execFileSync('git', ['init', '-b', 'trunk', alone], { stdio: 'ignore' });
    commit(alone, 'f', '1');
    assert.deepEqual(await readState(run, alone), {
      branch: 'trunk',
      defaultBranch: null,
      upstream: null,
      ahead: 0,
      behind: 0,
      own: null,
      hasRemote: false,
    });
    git(alone, 'branch', '-m', 'master');
    assert.equal((await readState(run, alone))?.defaultBranch, 'master');
    git(alone, 'checkout', '--detach');
    assert.equal(await readState(run, alone), null);
    assert.equal(await readState(run, path.join(w.root, 'missing')), null);
    // an upstream whose counts git cannot give is no standing
    git(w.a, 'switch', 'main');
    const odd = async (c: string, args: string[]) =>
      args[0] === 'rev-list' ? { ok: true, stdout: 'x y', stderr: '' } : run(c, args, { cwd: w.a });
    assert.equal(await readState(odd as any, w.a), null);
    const noCounts = async (c: string, args: string[]) =>
      args[0] === 'rev-list' ? { ok: false, stdout: '', stderr: 'bad' } : run(c, args, { cwd: w.a });
    assert.equal(await readState(noCounts as any, w.a), null);
  } finally {
    w.done();
  }
});

test('a new branch takes the uncommitted changes along, and a taken name gets a number', async () => {
  const w = world();
  try {
    fs.writeFileSync(path.join(w.a, 'a.txt'), 'dirty\n');
    assert.deepEqual(await startBranch(run, w.a, 'fix-it'), { ok: true, branch: 'fix-it' });
    assert.equal(git(w.a, 'branch', '--show-current').trim(), 'fix-it');
    assert.equal(fs.readFileSync(path.join(w.a, 'a.txt'), 'utf8'), 'dirty\n');
    git(w.a, 'switch', 'main');
    assert.deepEqual(await startBranch(run, w.a, 'fix-it'), { ok: true, branch: 'fix-it-2' });
    for (const bad of ['', '-x', 'a b', 'a..b', 5, null])
      assert.deepEqual(await startBranch(run, w.a, bad), { ok: false, text: 'The branch name is not valid.' });
    // a name git itself refuses
    assert.deepEqual(await startBranch(run, w.a, 'a.lock'), { ok: false, text: 'The branch name is not valid.' });
    // a switch git refuses is said with its words
    commit(w.b, 'a.txt', 'remote\n');
    git(w.b, 'push');
    git(w.a, 'switch', 'main');
    git(w.a, 'commit', '-am', 'dirty', '--allow-empty');
    const conflict = await startBranch(
      ((c: string, a: string[]) => run(c, a[0] === 'switch' ? ['switch', '--nope'] : a, { cwd: w.a })) as any,
      w.a,
      'zzz',
    );
    assert.equal(conflict.ok, false);
    assert.match((conflict as any).text, /^Couldn’t create zzz: /);
    // every name tried taken
    const taken = (async (c: string, a: string[]) =>
      a[0] === 'rev-parse' ? { ok: true, stdout: '', stderr: '' } : run(c, a, { cwd: w.a })) as any;
    assert.deepEqual(await startBranch(taken, w.a, 'n'), { ok: false, text: 'Every branch name tried is taken.' });
  } finally {
    w.done();
  }
});

test('push publishes a new branch, pushes later commits, and a rejected push is said so and never forced', async () => {
  const w = world();
  try {
    git(w.a, 'switch', '-c', 'feat');
    commit(w.a, 'f.txt', '1\n');
    assert.deepEqual(await pushBranch(run, w.a), { ok: true });
    assert.equal((await readState(run, w.a))?.upstream, 'origin/feat');
    commit(w.a, 'f.txt', '2\n');
    assert.deepEqual(await pushBranch(run, w.a), { ok: true });
    // someone else pushed to it: this push is rejected, with the sentence that offers Pull
    git(w.b, 'fetch');
    git(w.b, 'switch', 'feat');
    commit(w.b, 'g.txt', 'other\n');
    git(w.b, 'push');
    commit(w.a, 'f.txt', '3\n');
    const rejected = await pushBranch(run, w.a);
    assert.deepEqual(rejected, { ok: false, rejected: true, text: 'The remote has commits this branch lacks. Pull first.' });
    assert.equal(git(w.b, 'log', '--oneline', '-1').includes('edit g.txt'), true, 'the other commit is still on the remote');
    // no push of any run carried a force option
    for (const c of calls.filter((x) => x[1] === 'push')) assert.ok(!c.some((a) => /force|^-f$|^\+/.test(a)), c.join(' '));
    // another failure is said with git's words; a detached head cannot push
    git(w.a, 'remote', 'set-url', 'origin', path.join(w.root, 'nowhere.git'));
    const failed = await pushBranch(run, w.a);
    assert.equal(failed.ok, false);
    assert.equal((failed as any).rejected, false);
    assert.match((failed as any).text, /^Couldn’t push feat: /);
    git(w.a, 'checkout', '--detach');
    assert.deepEqual(await pushBranch(run, w.a), {
      ok: false,
      rejected: false,
      text: 'The folder is not on a branch. Switch to a branch before pushing.',
    });
  } finally {
    w.done();
  }
});

test('a push stopped by a hook says what the hook said; one the remote refuses says that, and neither says to pull', async () => {
  const w = world();
  try {
    git(w.a, 'switch', '-c', 'feat');
    commit(w.a, 'f.txt', '1\n');
    const hook = path.join(w.a, git(w.a, 'rev-parse', '--git-path', 'hooks/pre-push').trim());
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, '#!/bin/sh\necho "2 tests failed" >&2\nexit 1\n', { mode: 0o755 });
    const stopped: any = await pushBranch(run, w.a);
    assert.deepEqual([stopped.ok, stopped.rejected, stopped.text], [false, false, 'A git hook stopped the push.']);
    assert.match(stopped.hook, /^2 tests failed/);
    fs.rmSync(hook);
    // the remote's own rule (a protected branch): git's words, no hook of this repository and nothing to pull
    const bare = git(w.a, 'remote', 'get-url', 'origin').trim();
    const rule = path.join(bare, 'hooks', 'update');
    fs.mkdirSync(path.dirname(rule), { recursive: true });
    fs.writeFileSync(rule, '#!/bin/sh\necho "this branch is protected"\nexit 1\n', { mode: 0o755 });
    const refused: any = await pushBranch(run, w.a);
    assert.deepEqual([refused.ok, refused.rejected, refused.hook], [false, false, undefined]);
    assert.match(refused.text, /^Couldn’t push feat: /);
  } finally {
    w.done();
  }
});

/** `w.a` and `w.b` both have a commit of their own on main, and `w.b`'s is pushed. */
function diverge(w: ReturnType<typeof world>, theirs: [string, string], mine: [string, string]) {
  commit(w.b, ...theirs);
  git(w.b, 'push');
  commit(w.a, ...mine);
}
const subjects = (dir: string) => git(dir, 'log', '--format=%s').trim().split('\n');

test('pull fast-forwards a branch that is only behind; a failure keeps git’s words', async () => {
  const w = world();
  try {
    commit(w.b, 'b.txt', '1\n');
    git(w.b, 'push');
    assert.deepEqual(await pullBranch(run, w.a), { ok: true });
    assert.deepEqual(subjects(w.a), ['edit b.txt', 'one']);
    const lost = await pullBranch((async () => ({ ok: false, stdout: '', stderr: '' })) as any, w.a);
    assert.deepEqual(lost, { ok: false, text: 'Couldn’t pull: git failed' });
  } finally {
    w.done();
  }
});

test('commits on both sides are merged, or rebased when the user’s git says so, and other work in the folder stays', async () => {
  for (const [preference, expected] of [
    [null, ['Merge', 'edit b.txt', 'edit mine.txt', 'one']],
    ['false', ['Merge', 'edit b.txt', 'edit mine.txt', 'one']],
    ['true', ['edit b.txt', 'edit mine.txt', 'one']],
  ] as const) {
    const w = world();
    try {
      if (preference) git(w.a, 'config', 'pull.rebase', preference);
      diverge(w, ['b.txt', '1\n'], ['mine.txt', 'mine\n']);
      fs.writeFileSync(path.join(w.a, 'notes.txt'), 'not committed\n');
      assert.deepEqual(await pullBranch(run, w.a), { ok: true });
      const made = subjects(w.a).map((line) => (line.startsWith('Merge remote-tracking branch') ? 'Merge' : line));
      assert.deepEqual(made.sort(), [...expected]);
      assert.equal(fs.readFileSync(path.join(w.a, 'notes.txt'), 'utf8'), 'not committed\n');
      assert.deepEqual(await pushBranch(run, w.a), { ok: true }, 'the push that was rejected goes through now');
    } finally {
      w.done();
    }
  }
});

test('a pull that would conflict names the files and changes nothing', async () => {
  const w = world();
  try {
    diverge(w, ['a.txt', 'theirs\n'], ['a.txt', 'mine\n']);
    fs.writeFileSync(path.join(w.a, 'notes.txt'), 'not committed\n');
    const before = [git(w.a, 'rev-parse', 'HEAD'), git(w.a, 'status', '--porcelain')];
    assert.deepEqual(await pullBranch(run, w.a), {
      ok: false,
      text: 'The remote’s commits conflict with this branch.',
      conflicts: ['a.txt'],
    });
    assert.deepEqual([git(w.a, 'rev-parse', 'HEAD'), git(w.a, 'status', '--porcelain')], before);
    assert.equal(fs.readFileSync(path.join(w.a, 'a.txt'), 'utf8'), 'mine\n');
    // a git without the dry run leaves the choice to the user
    const old = (cmd: string, args: string[], opts: { cwd: string }) =>
      args[0] === 'merge-tree' ? Promise.resolve({ ok: false, stdout: '', stderr: 'usage: git merge-tree' }) : run(cmd, args, opts);
    assert.deepEqual(await pullBranch(old, w.a), {
      ok: false,
      text: 'The branches have diverged. Merge or rebase it in a terminal.',
    });
  } finally {
    w.done();
  }
});

test('a merge or rebase that stops part way is undone, and unsaved edits it would overwrite stop it first', async () => {
  for (const rebase of [false, true]) {
    const w = world();
    try {
      if (rebase) git(w.a, 'config', 'pull.rebase', 'true');
      diverge(w, ['a.txt', 'theirs\n'], ['mine.txt', 'mine\n']);
      const head = git(w.a, 'rev-parse', 'HEAD');
      // an edit to the very file the remote changed: git refuses, and the edit is still there
      fs.writeFileSync(path.join(w.a, 'a.txt'), 'unsaved\n');
      const refused = await pullBranch(run, w.a);
      assert.equal(refused.ok, false);
      assert.match((refused as any).text, /^Couldn’t pull: /);
      assert.equal(fs.readFileSync(path.join(w.a, 'a.txt'), 'utf8'), 'unsaved\n');
      assert.equal(git(w.a, 'rev-parse', 'HEAD'), head);
      git(w.a, 'checkout', '--', 'a.txt');
      if (rebase) continue;
      // a hook that stops the merge commit: no merge is left under way
      const hook = path.join(w.a, git(w.a, 'rev-parse', '--git-path', 'hooks/pre-merge-commit').trim());
      fs.mkdirSync(path.dirname(hook), { recursive: true });
      fs.writeFileSync(hook, '#!/bin/sh\necho "no merges today" >&2\nexit 1\n', { mode: 0o755 });
      const stopped = await pullBranch(run, w.a);
      assert.match((stopped as any).text, /no merges today/);
      assert.equal(git(w.a, 'rev-parse', 'HEAD'), head);
      assert.equal(git(w.a, 'status', '--porcelain'), '');
      assert.equal(fs.existsSync(path.join(w.a, '.git', 'MERGE_HEAD')), false);
    } finally {
      w.done();
    }
  }
});

test('a rebase that stops on one commit of its own is undone, though the two ends would merge', async () => {
  const w = world();
  try {
    git(w.a, 'config', 'pull.rebase', 'true');
    commit(w.b, 'a.txt', 'theirs\n');
    git(w.b, 'push');
    // mine changes the same line and takes it back: only the commit in between conflicts
    commit(w.a, 'a.txt', 'mine\n');
    commit(w.a, 'a.txt', '1\n');
    const head = git(w.a, 'rev-parse', 'HEAD');
    const stopped = await pullBranch(run, w.a);
    assert.equal(stopped.ok, false);
    assert.equal(git(w.a, 'rev-parse', 'HEAD'), head);
    assert.equal(git(w.a, 'status', '--porcelain'), '');
    assert.equal(fs.existsSync(path.join(w.a, '.git', 'rebase-merge')), false, 'no rebase is left under way');
  } finally {
    w.done();
  }
});

test('a merge, cherry-pick or revert the user has not concluded is theirs: Pull tries nothing', async () => {
  const w = world();
  const said = { ok: false, text: 'Finish the merge, cherry-pick or revert here first.' };
  try {
    git(w.a, 'switch', '-c', 'side');
    commit(w.a, 'a.txt', 'side\n');
    git(w.a, 'switch', 'main');
    diverge(w, ['b.txt', '1\n'], ['a.txt', 'mine\n']);
    /** Begins what conflicts on a.txt, and resolves it by hand. */
    const byHand = (...command: string[]) => {
      assert.throws(() => git(w.a, ...command));
      fs.writeFileSync(path.join(w.a, 'a.txt'), 'both, by hand\n');
      git(w.a, 'add', 'a.txt');
    };
    const kept = () => assert.equal(fs.readFileSync(path.join(w.a, 'a.txt'), 'utf8'), 'both, by hand\n');
    for (const command of ['merge', 'cherry-pick']) {
      byHand(command, 'side');
      calls.length = 0;
      assert.deepEqual(await pullBranch(run, w.a), said);
      assert.ok(!calls.some((c) => ['pull', 'merge', 'rebase'].includes(c[1])), 'nothing was tried');
      kept();
      git(w.a, command, '--abort');
    }
    // a merge begun in a terminal while the remote was read is not undone either
    const racing = async (cmd: string, args: string[], opts: { cwd: string }) => {
      const result = await run(cmd, args, opts);
      if (args[0] === 'pull') byHand('merge', 'side');
      return result;
    };
    const late = await pullBranch(racing, w.a);
    assert.match((late as any).text, /^Couldn’t pull: /);
    kept();
    assert.equal(fs.existsSync(path.join(w.a, '.git', 'MERGE_HEAD')), true);
  } finally {
    w.done();
  }
});

test('a push or pull asked for on a branch the folder has left does nothing', async () => {
  const w = world();
  try {
    commit(w.a, 'a.txt', '2\n');
    calls.length = 0;
    const text = 'This folder is on main now. Nothing was changed.';
    assert.deepEqual(await pushBranch(run, w.a, 'feat'), { ok: false, rejected: false, text });
    assert.deepEqual(await pullBranch(run, w.a, 'feat'), { ok: false, text });
    assert.ok(!calls.some((c) => ['push', 'pull'].includes(c[1])));
    assert.deepEqual(await pushBranch(run, w.a, 'main'), { ok: true });
  } finally {
    w.done();
  }
});
