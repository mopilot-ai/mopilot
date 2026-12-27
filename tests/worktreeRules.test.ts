// The worktree cleanup rules over real repositories under a temporary home and root: what each rule removes, everything that keeps a worktree, and the hourly run with its ledger.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { ALL, DAY, world } from './support/worktree-rules.ts';
import { NO_RULES, anyRule, ruleReason, worktreeRules } from '../shared/worktreeRules.mjs';

const require = createRequire(import.meta.url);
const git = require('../electron/platform/git.cjs');
const run = require('../electron/platform/gitRun.cjs').git;
const { createRules } = require('../electron/platform/worktreeRules.cjs');

test('a saved value is rules only where it says so exactly', () => {
  assert.deepEqual(worktreeRules(undefined), NO_RULES);
  assert.deepEqual(worktreeRules('yes'), NO_RULES);
  assert.deepEqual(worktreeRules({ merged: 1, empty: 'true', unusedDays: 3 }), NO_RULES);
  assert.deepEqual(worktreeRules(ALL), ALL);
  assert.equal(anyRule(NO_RULES), false);
  for (const one of [{ merged: true }, { empty: true }, { deletedChat: true }, { unusedDays: 14 }])
    assert.equal(anyRule(worktreeRules(one)), true);
  assert.equal(ruleReason('unused', 14), 'Not used for 14 days');
});

test('each rule takes its own worktrees, and only when it is on', async (t) => {
  const w = world(t);
  const done = await w.merged();
  const empty = await w.add();
  const squashed = await w.add();
  w.commit(squashed.path, 'c.txt', 'c\n');
  w.at(w.repo, 'merge', '--quiet', '--squash', squashed.branch);
  w.at(w.repo, 'commit', '--quiet', '-m', 'squashed');
  assert.deepEqual(await w.found(), { [done.path]: 'merged', [empty.path]: 'empty', [squashed.path]: 'merged' });
  assert.deepEqual(await w.found(NO_RULES), {});
  assert.deepEqual(await w.found({ ...NO_RULES, empty: true }), { [empty.path]: 'empty' });
});

test('pushed work goes only for a deleted chat or after the days; work on no remote and not merged stays', async (t) => {
  const w = world(t);
  const local = await w.add();
  w.commit(local.path, 'local.txt');
  const pushed = await w.add();
  w.commit(pushed.path, 'pushed.txt');
  const bare = path.join(w.home, 'remote.git');
  w.at(w.home, 'init', '--quiet', '--bare', bare);
  w.at(w.repo, 'remote', 'add', 'origin', bare);
  w.at(pushed.path, 'push', '--quiet', 'origin', pushed.branch);
  w.state.chats = [w.chat('a', pushed.path, { usedAt: w.state.now })];
  assert.deepEqual(await w.found(), {});
  // its chat is deleted: the ledger knew it was in there
  w.state.deleted.add('a');
  w.state.chats = [];
  assert.deepEqual(await w.found(), { [pushed.path]: 'deletedChat' });
  w.state.deleted.clear();
  w.state.now += 8 * DAY;
  assert.deepEqual(await w.found(), { [pushed.path]: 'unused' });
  // a chat whose last use is unknown keeps it; one used lately does too
  w.state.chats = [w.chat('a', pushed.path, { usedAt: null })];
  assert.deepEqual(await w.found(), {});
  w.state.chats = [w.chat('a', pushed.path, { usedAt: w.state.now - DAY })];
  assert.deepEqual(await w.found(), {});
});

test('whatever the rules say, a worktree with anything to lose or anyone in it stays', async (t) => {
  const w = world(t);
  const make: Record<string, (dir: string, branch: string) => void> = {
    uncommitted: (dir) => fs.writeFileSync(path.join(dir, 'a.txt'), 'changed'),
    untracked: (dir) => fs.writeFileSync(path.join(dir, 'new.txt'), 'x'),
    ignored: (dir) => fs.writeFileSync(path.join(dir, '.env'), 'SECRET=1'),
    hidden: (dir) => {
      w.at(dir, 'update-index', '--assume-unchanged', 'a.txt');
      fs.writeFileSync(path.join(dir, 'a.txt'), 'changed');
    },
    stash: (dir) => {
      fs.writeFileSync(path.join(dir, 'a.txt'), 'stashed');
      w.at(dir, 'stash', 'push', '--quiet');
    },
    'named stash': (dir) => {
      fs.writeFileSync(path.join(dir, 'a.txt'), 'stashed');
      w.at(dir, 'stash', 'push', '--quiet', '-m', 'keep this');
    },
    locked: (dir) => w.at(w.repo, 'worktree', 'lock', dir),
    detached: (dir) => w.at(dir, 'checkout', '--quiet', '--detach'),
    process: (dir) => w.state.cwds!.push(path.join(dir)),
    held: (dir) => w.state.chats!.push(w.chat('h', dir, { held: true })),
    'added folder': (dir) => w.state.chats!.push(w.chat('f', '/elsewhere', { held: true, folders: ['/elsewhere', dir] })),
  };
  for (const [name, spoil] of Object.entries(make)) {
    const wt = await w.merged(`${name.replace(' ', '-')}.txt`);
    spoil(wt.path, wt.branch);
  }
  // not MoPilot's: a worktree under the root with no marker, and the main checkout
  w.at(w.repo, 'worktree', 'add', '--quiet', '-b', 'by-hand', path.join(w.root, 'hand', 'demo'));
  assert.deepEqual(await w.found(), {});
});

test('a stash made after the branch was renamed still keeps it, and one of another branch does not', async (t) => {
  const w = world(t);
  const wt = await w.merged();
  fs.writeFileSync(path.join(w.repo, 'a.txt'), 'on main');
  w.at(w.repo, 'stash', 'push', '--quiet');
  assert.deepEqual(await w.found(), { [wt.path]: 'merged' });
  fs.writeFileSync(path.join(wt.path, 'a.txt'), 'mine');
  w.at(wt.path, 'stash', 'push', '--quiet');
  w.at(wt.path, 'branch', '--quiet', '-m', 'renamed');
  assert.deepEqual(await w.found(), {});
});

test('a branch whose history is gone is neither merged nor empty', async (t) => {
  const w = world(t);
  await w.merged();
  await w.add();
  w.at(w.repo, 'reflog', 'expire', '--expire=all', '--all');
  assert.deepEqual(await w.found({ ...NO_RULES, merged: true, empty: true }), {});
});

test('what cannot be read for certain keeps everything', async (t) => {
  const w = world(t);
  const wt = await w.merged();
  w.state.cwds = null;
  await assert.rejects(w.found(), /running programs/);
  w.state.cwds = [];
  w.state.now = Date.now();
  assert.deepEqual(await w.found(), {}, 'one just made is still being set up');
  w.state.now += 2 * 3_600_000;
  const marker = path.join(path.dirname(wt.path), '.mopilot-worktree.json');
  const info = JSON.parse(fs.readFileSync(marker, 'utf8'));
  // the branch it started from is its own: nothing to be merged into but main
  fs.writeFileSync(marker, JSON.stringify({ ...info, sourceBranch: wt.branch }));
  assert.deepEqual(await w.found(), { [wt.path]: 'merged' });
  for (const broken of ['ls-files', 'rev-list', 'stash', 'symbolic-ref']) {
    const rules = createRules({
      list: async (r: string) => git.listWorktrees(r, true),
      git: async (args: string[], cwd: string) => (args[0] === broken ? { ok: false, stdout: '' } : run(args, cwd)),
      remove: git.removeWorktree,
      adopted: () => null,
      canonical: git.canonical,
      defaultBranch: async () => 'main',
      chats: async () => [],
      processes: async () => [],
      knownChats: () => [],
      noteChats: () => {},
      isDeleted: () => false,
      now: () => w.state.now,
    });
    assert.deepEqual(await rules.survey(w.root, ALL), [], broken);
  }
  // one that throws while judged is left, not the whole run
  fs.rmSync(marker);
  fs.writeFileSync(marker, JSON.stringify(info));
  const throwing = createRules({
    list: async (r: string) => git.listWorktrees(r, true),
    git: run,
    remove: git.removeWorktree,
    adopted: () => null,
    canonical: git.canonical,
    defaultBranch: async () => {
      throw new Error('boom');
    },
    chats: async () => [],
    processes: async () => [],
    knownChats: () => [],
    noteChats: () => {},
    isDeleted: () => false,
    now: () => w.state.now,
  });
  assert.deepEqual(await throwing.survey(w.root, ALL), []);
});
