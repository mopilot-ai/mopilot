// What a removed worktree comes back as: the branch it had at removal, under a linked worktree folder, and only where the folder setting still reaches. Temporary repositories and roots only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { running, world } from './support/worktree-rules.ts';
import { NO_RULES } from '../shared/worktreeRules.mjs';

const require = createRequire(import.meta.url);
const git = require('../electron/platform/git.cjs');
const run = require('../electron/platform/gitRun.cjs').git;
const { archiveWorktree } = require('../electron/platform/worktreeArchive.cjs');

const MERGED = { ...NO_RULES, merged: true };

type World = ReturnType<typeof world>;

const onBranch = (w: World, dir: string) => w.at(dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
const restore = (w: World, p: string, root = w.root) => git.worktreeRestore(p, root, w.repo, 'mopilot/');
const gitDir = (w: World, dir: string) => w.at(dir, 'rev-parse', '--git-dir').trim();

/** A worktree that moved to `branch` after it was made, with a commit there that main has too. */
async function movedOn(w: World, how: 'switch' | 'rename') {
  const wt = await w.add();
  if (how === 'switch') w.at(wt.path, 'switch', '--quiet', '-c', 'feature/login');
  else w.at(wt.path, 'branch', '-m', 'feature/login');
  w.commit(wt.path, 'login.txt');
  w.at(w.repo, 'merge', '--quiet', '--no-ff', '-m', 'merge', 'feature/login');
  return wt;
}

for (const how of ['switch', 'rename'] as const)
  test(`a worktree comes back on the branch it was removed with, after a ${how}`, async (t) => {
    const w = world(t);
    const wt = await movedOn(w, how);
    const { runs } = running(w);
    assert.equal((await runs.run(MERGED, null)).length, 1);
    const back = await restore(w, wt.path);
    assert.deepEqual([back.ok, back.branch, back.error], [true, 'feature/login', undefined]);
    assert.equal(onBranch(w, wt.path), 'feature/login');
    assert.ok(fs.existsSync(path.join(wt.path, 'login.txt')));
  });

test('a worktree whose kept branch was deleted by hand since does not come back, and says so', async (t) => {
  const w = world(t);
  const wt = await movedOn(w, 'switch');
  assert.equal((await running(w).runs.run(MERGED, null)).length, 1);
  w.at(w.repo, 'branch', '--quiet', '-D', 'feature/login');
  const back = await restore(w, wt.path);
  assert.equal(back.ok, false);
  assert.match(back.error, /^The branch for this worktree .* is gone$/);
  assert.equal(fs.existsSync(wt.path), false);
});

test('a holder that keeps other files does not send the worktree back to the branch it was made with', async (t) => {
  const w = world(t);
  t.mock.method(os, 'homedir', () => w.home);
  const wt = await movedOn(w, 'switch');
  fs.writeFileSync(path.join(path.dirname(wt.path), 'notes.txt'), 'mine');
  assert.equal(await git.removeWorktree({ path: wt.path, repo: w.repo }), true);
  assert.equal((await restore(w, wt.path)).branch, 'feature/login');
});

test('a branch that archive deleted after a switch is the one made again', async (t) => {
  const w = world(t);
  const wt = await movedOn(w, 'switch');
  const done = await archiveWorktree(wt.path, { folders: async () => [] });
  assert.deepEqual([done.removed, done.kept], [true, undefined]);
  assert.equal((await restore(w, wt.path)).branch, 'feature/login');
});

test('a worktree an earlier version removed with its branch comes back from the record of that; one with no record does not', async (t) => {
  const w = world(t);
  const wt = await w.merged();
  const done = await archiveWorktree(wt.path, { folders: async () => [] });
  assert.deepEqual([done.removed, done.kept], [true, undefined]);
  // that version noted no branch when it removed a worktree
  w.at(w.repo, 'config', '--unset', `mopilotremoved.${path.basename(path.dirname(wt.path))}.branch`);
  assert.equal((await restore(w, wt.path)).branch, wt.branch);
  assert.match((await restore(w, path.join(w.root, 'zzzz', 'demo'))).error, /^The branch for this worktree .* is gone$/);
});

test('a narrowed checkout stays narrowed on the branch it moved to', async (t) => {
  const w = world(t);
  for (const dir of ['app', 'docs']) {
    fs.mkdirSync(path.join(w.repo, dir));
    fs.writeFileSync(path.join(w.repo, dir, 'f.txt'), dir);
  }
  w.at(w.repo, 'add', '.');
  w.at(w.repo, 'commit', '--quiet', '-m', 'folders');
  const made = await git.worktreeAdd(w.repo, { root: w.root, sparse: ['app'] });
  assert.ok(made.ok, made.error);
  w.at(made.worktree, 'switch', '--quiet', '-c', 'narrow');
  assert.equal(await git.removeWorktree({ path: made.worktree, repo: w.repo }), true);
  assert.equal((await restore(w, made.worktree)).branch, 'narrow');
  assert.equal(fs.existsSync(path.join(made.worktree, 'docs')), false);
  assert.ok(fs.existsSync(path.join(made.worktree, 'app', 'f.txt')));
});

test('a detached or half removed worktree notes no branch, and a holder with no marker is left without one', async (t) => {
  const w = world(t);
  t.mock.method(os, 'homedir', () => w.home);
  const note = async (p: string) => {
    const id = path.basename(path.dirname(p));
    return (await run(['config', '--get', `mopilotremoved.${id}.branch`], w.repo)).stdout.trim();
  };
  const detached = await w.add();
  w.at(detached.path, 'switch', '--quiet', '--detach');
  assert.equal(await git.removeWorktree({ path: detached.path, repo: w.repo }), true);
  assert.equal(await note(detached.path), '');
  // its .git file is gone: git would answer for whatever repository is above the folder
  const half = await w.add();
  fs.rmSync(gitDir(w, half.path), { recursive: true });
  fs.rmSync(path.join(half.path, '.git'));
  await git.removeWorktree({ path: half.path, repo: w.repo });
  assert.equal(await note(half.path), '');
  const bare = await w.add();
  const marker = path.join(path.dirname(bare.path), '.mopilot-worktree.json');
  fs.rmSync(marker);
  fs.writeFileSync(path.join(path.dirname(bare.path), 'notes.txt'), 'mine');
  assert.equal(await git.removeWorktree({ path: bare.path, repo: w.repo }), true);
  assert.equal(fs.existsSync(marker), false);
  assert.equal(await note(bare.path), bare.branch);
});

test('a chat that records the real folder under a linked worktree folder gets its worktree back', async (t) => {
  const w = world(t);
  const disk = path.join(w.home, 'disk');
  fs.mkdirSync(disk);
  fs.symlinkSync(disk, w.root);
  const wt = await w.merged();
  const real = fs.realpathSync(wt.path);
  assert.notEqual(real, wt.path);
  const { runs } = running(w);
  assert.equal((await runs.run(MERGED, null)).length, 1);
  const back = await restore(w, path.join(real, 'sub'));
  assert.deepEqual([back.ok, back.restored, back.error], [true, true, undefined]);
  assert.ok(fs.existsSync(path.join(real, 'b.txt')));
});

test('a chat is promised its worktree back only while the worktree folder still reaches it', async (t) => {
  const w = world(t);
  const wt = await w.merged();
  w.state.chats = [w.chat('a', wt.path)];
  const { runs, settings } = running(w);
  assert.equal((await runs.run(MERGED, null)).length, 1);
  assert.equal(runs.cleaned('a').path, wt.path);
  settings.root = path.join(w.home, 'elsewhere');
  assert.equal((await restore(w, wt.path, settings.root)).ok, false);
  assert.equal(runs.cleaned('a'), null);
  settings.root = w.root;
  assert.equal(runs.cleaned('a').path, wt.path);
});
