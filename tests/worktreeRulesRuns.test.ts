// When the worktree cleanup rules run and what a run leaves behind: what was shown, the list, the hourly run, stopping midway, a run that cannot look, and restoring.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ALL, running, world } from './support/worktree-rules.ts';
import { NO_RULES, rulesInBoth } from '../shared/worktreeRules.mjs';

const require = createRequire(import.meta.url);
const git = require('../electron/platform/git.cjs');
const run = require('../electron/platform/gitRun.cjs').git;
const { createRules, LOOKS } = require('../electron/platform/worktreeRules.cjs');
const { createLedger, FIRST_MS, POLL_MS, RUN_MS } = require('../electron/platform/worktreeRulesRuns.cjs');

test('a run removes only what was shown, lists it, keeps the branch and tells the chat until the folder is back', async (t) => {
  const w = world(t);
  const shown = await w.merged('shown.txt');
  const other = await w.merged('other.txt');
  w.state.chats = [w.chat('a', shown.path)];
  const { runs, seen } = running(w);
  assert.equal((await runs.preview(ALL)).length, 2);
  const removed = await runs.run(ALL, [shown.path]);
  assert.deepEqual(
    removed.map((i: any) => i.path),
    [shown.path],
  );
  assert.equal(fs.existsSync(shown.path), false);
  assert.equal(fs.existsSync(other.path), true);
  assert.match(w.at(w.repo, 'branch', '--list', shown.branch), /\S/);
  assert.deepEqual(seen.ready, [shown.path]);
  assert.equal(seen.changed, 1);
  assert.equal(runs.removals()[0].branch, shown.branch);
  assert.equal(runs.removals()[0].reason, 'Branch merged');
  assert.deepEqual(runs.cleaned('a'), { path: shown.path, branch: shown.branch });
  assert.equal(runs.cleaned('b'), null);
  assert.equal(runs.cleaned('toString'), null);
  // read again from disk by the next start
  const again = createLedger(path.join(w.home, 'data', 'rules.json'));
  assert.equal(again.data().removals.length, 1);
  fs.mkdirSync(shown.path, { recursive: true });
  assert.equal(runs.cleaned('a'), null);
});

test('nothing runs with no rule, no usable root or a low battery', async (t) => {
  const w = world(t);
  const wt = await w.merged();
  const { runs, settings } = running(w);
  assert.deepEqual(await runs.run(NO_RULES, null), []);
  settings.low = true;
  assert.deepEqual(await runs.run(ALL, null), []);
  settings.low = false;
  settings.root = null;
  assert.deepEqual(await runs.run(ALL, null), []);
  assert.deepEqual(await runs.preview(ALL), []);
  assert.equal(fs.existsSync(wt.path), true);
});

test('the hourly run waits for the app to be idle, and a turn starting meanwhile waits for the removal', async (t) => {
  const w = world(t);
  const wt = await w.merged();
  let settled: Promise<unknown> | null = null;
  let other = false;
  const { runs, seen, settings } = running(w, {
    ready: async () => {
      settled = runs.settled(path.join(wt.path, 'sub')).then(() => fs.existsSync(wt.path));
      await runs.settled(w.repo);
      other = true;
    },
  });
  await runs.settled(wt.path);
  settings.rules = NO_RULES;
  await runs.tick();
  settings.rules = ALL;
  settings.idle = false;
  await runs.tick();
  assert.equal(fs.existsSync(wt.path), true);
  settings.idle = true;
  runs.start();
  assert.equal(seen.timers[0].ms, FIRST_MS);
  seen.timers[0].fn();
  while (seen.timers.length < 2) await new Promise((r) => setTimeout(r, 20));
  assert.equal(seen.timers[1].ms, POLL_MS);
  assert.equal(fs.existsSync(wt.path), false);
  assert.equal(await settled, false);
  assert.equal(other, true);
  // once an hour at most
  const next = await w.merged('later.txt');
  w.state.now += RUN_MS - 1;
  await runs.tick();
  assert.equal(fs.existsSync(next.path), true);
  settings.fail = true;
  seen.timers[1].fn();
  while (seen.timers.length < 3) await new Promise((r) => setTimeout(r, 20));
  runs.stop();
  assert.equal(seen.cleared, 1);
  seen.timers[2].fn();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(seen.timers.length, 3);
});

test('one that changed or could not be removed is left, and the next still goes', async (t) => {
  const w = world(t);
  const first = await w.merged('one.txt');
  const second = await w.merged('two.txt');
  const { runs, seen } = running(w, {
    ready: async (item: any) => {
      if (item.path === first.path) throw new Error('could not note the project');
      // written after it was judged: the safe removal refuses it
      fs.writeFileSync(path.join(item.path, 'late.txt'), 'x');
    },
  });
  assert.deepEqual(await runs.run(ALL, null), []);
  assert.equal(seen.changed, 0);
  assert.equal(fs.existsSync(first.path), true);
  assert.equal(fs.existsSync(path.join(second.path, 'late.txt')), true);
  assert.equal(await w.rules.remove(w.root, path.join(w.root, 'none', 'demo'), ALL, async () => {}), null);
});

test('a damaged ledger is forgotten, and one that cannot be saved costs nothing', async (t) => {
  const w = world(t);
  const file = path.join(w.home, 'broken.json');
  fs.writeFileSync(file, '{');
  const ledger = createLedger(file);
  assert.deepEqual(ledger.data().removals, []);
  ledger.noteChats('k', []);
  ledger.noteChats('k', ['a']);
  ledger.noteChats('k', ['a', 'b']);
  assert.deepEqual(ledger.knownChats('k'), ['a', 'b']);
  const blocked = createLedger(path.join(file, 'under-a-file.json'));
  blocked.save();
  assert.deepEqual(blocked.data().removals, []);
});

test('commits that cancel out, or hold nothing, are not a merged branch', async (t) => {
  const w = world(t);
  const reverted = await w.add();
  w.commit(reverted.path);
  w.at(reverted.path, 'revert', '--no-edit', 'HEAD');
  const hollow = await w.add();
  w.at(hollow.path, 'commit', '--quiet', '--allow-empty', '-m', 'note');
  const squashed = await w.add();
  w.commit(squashed.path, 's.txt');
  w.at(w.repo, 'merge', '--quiet', '--squash', squashed.branch);
  w.at(w.repo, 'commit', '--quiet', '-m', 'squashed');
  assert.deepEqual(await w.found(), { [squashed.path]: 'merged' });
});

test('two rule sets agree only where both say on', () => {
  assert.deepEqual(rulesInBoth(ALL, ALL), ALL);
  assert.deepEqual(rulesInBoth(ALL, NO_RULES), NO_RULES);
  assert.deepEqual(rulesInBoth({ ...ALL, unusedDays: 30 }, ALL), { ...ALL, unusedDays: null });
});

test('each removal is saved and shown at once, not when the run ends', async (t) => {
  const w = world(t);
  await w.merged('one.txt');
  await w.merged('two.txt');
  const onDisk: number[] = [];
  const shown: number[] = [];
  const file = path.join(w.home, 'data', 'rules.json');
  const { runs } = running(w, {
    ready: async () => void onDisk.push(fs.existsSync(file) ? createLedger(file).data().removals.length : 0),
    changed: () => shown.push(createLedger(file).data().removals.length),
  });
  await runs.run(ALL, null);
  assert.deepEqual(onDisk, [0, 1]);
  assert.deepEqual(shown, [1, 2]);
});

test('a rule turned off, a folder moved, a battery run down or a person back ends the run', async (t) => {
  const w = world(t);
  await w.merged('one.txt');
  await w.merged('two.txt');
  await w.merged('three.txt');
  await w.merged('four.txt');
  const left = () => fs.readdirSync(w.root).filter((id) => fs.existsSync(path.join(w.root, id, 'demo'))).length;
  for (const [change, stops] of [
    ['rules', (s: any) => (s.rules = NO_RULES)],
    ['root', (s: any) => (s.root = w.home)],
    ['battery', (s: any) => (s.low = true)],
  ] as const) {
    const before = left();
    const made = running(w, { ready: async () => void stops(made.settings) });
    await made.runs.run(ALL, null);
    assert.equal(left(), before - 1, change);
  }
  const before = left();
  assert.equal(before, 1);
  // the hourly run only: what the person confirmed goes while they are at the computer
  const made = running(w);
  await w.merged('five.txt');
  made.settings.idle = true;
  const busy = running(w, { ready: async () => void (busy.settings.idle = false) });
  w.state.now += RUN_MS;
  await busy.runs.tick();
  assert.equal(left(), 1);
});

test('a run that cannot look says why under the setting, once, until one can', async (t) => {
  const w = world(t);
  const wt = await w.merged();
  w.state.cwds = null;
  const { runs, seen } = running(w);
  await assert.rejects(runs.preview(ALL), /running programs/);
  assert.equal(runs.blocked(), null);
  await assert.rejects(runs.run(ALL, null), /running programs/);
  await assert.rejects(runs.run(ALL, null), /running programs/);
  assert.match(runs.blocked()!, /running programs/);
  assert.equal(seen.changed, 1);
  w.state.cwds = [];
  await runs.run(ALL, []);
  assert.equal(runs.blocked(), null);
  assert.equal(seen.changed, 2);
  assert.equal(fs.existsSync(wt.path), true);
});

test('two restores of one folder at once make one worktree and fail neither', async (t) => {
  const w = world(t);
  // the kit does this already; said again where a worktree is removed by hand: never a folder under the real home
  t.mock.method(os, 'homedir', () => w.home);
  const wt = await w.add();
  assert.equal(await git.removeWorktree({ path: wt.path, repo: w.repo }), true);
  const both = await Promise.all([git.worktreeRestore(wt.path, w.root, w.repo), git.worktreeRestore(wt.path, w.root, w.repo)]);
  assert.deepEqual(
    both.map((r: any) => [r.ok, r.restored]),
    [
      [true, true],
      [true, false],
    ],
  );
});

test('a command that is over in a moment does not keep a worktree, and one that keeps running does', async (t) => {
  const w = world(t);
  const wt = await w.merged();
  let busy = 1;
  let pauses = 0;
  const rules = createRules({
    list: async (r: string) => git.listWorktrees(r, true),
    git: run,
    remove: git.removeWorktree,
    adopted: () => null,
    canonical: git.canonical,
    defaultBranch: async () => 'main',
    chats: async () => [],
    processes: async () => (busy-- > 0 ? [wt.path] : []),
    knownChats: () => [],
    noteChats: () => {},
    isDeleted: () => false,
    now: () => w.state.now,
    pause: async () => void pauses++,
  });
  assert.equal((await rules.survey(w.root, ALL)).length, 1);
  assert.equal(pauses, 1);
  busy = Infinity;
  assert.deepEqual(await rules.survey(w.root, ALL), []);
  assert.equal(pauses, 1 + LOOKS);
  assert.equal(await rules.remove(w.root, wt.path, ALL, async () => {}), null);
  assert.equal(fs.existsSync(wt.path), true);
  busy = 1;
  assert.ok(await rules.remove(w.root, wt.path, ALL, async () => {}));
});
