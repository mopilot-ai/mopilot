// The kit of the worktree cleanup rules' tests: real repositories under a temporary home and root, and the hourly run over them.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const git = require('../../electron/platform/git.cjs');
const run = require('../../electron/platform/gitRun.cjs').git;
const { createCleanup } = require('../../electron/platform/worktreeCleanup.cjs');
const { createRules } = require('../../electron/platform/worktreeRules.cjs');
const { createRuns, createLedger } = require('../../electron/platform/worktreeRulesRuns.cjs');

export const DAY = 86_400_000;
export const ALL = { merged: true, empty: true, deletedChat: true, unusedDays: 7 };

export const put = (dir: string, name: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  fs.writeFileSync(path.join(dir, name), text);
};

export function world(t: any) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wtrules-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => home);
  const at = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd }).toString();
  const repo = path.join(home, 'src', 'demo');
  fs.mkdirSync(repo, { recursive: true });
  at(repo, 'init', '--quiet', '--initial-branch=main');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  fs.writeFileSync(path.join(repo, '.gitignore'), '.env\n');
  at(repo, 'add', '.');
  at(repo, 'commit', '--quiet', '-m', 'first');
  const root = path.join(home, 'trees');
  const state = {
    now: Date.now() + 2 * 3_600_000,
    chats: [] as any[] | null,
    cwds: [] as string[] | null,
    deleted: new Set<string>(),
  };
  const ledger = createLedger(path.join(home, 'data', 'rules.json'));
  const rules = createRules({
    list: async (r: string) => git.listWorktrees(r, true),
    git: run,
    remove: git.removeWorktree,
    adopted: () => null,
    canonical: git.canonical,
    defaultBranch: async () => 'main',
    chats: async () => state.chats,
    processes: async () => state.cwds,
    knownChats: ledger.knownChats,
    noteChats: ledger.noteChats,
    isDeleted: (id: string) => state.deleted.has(id),
    now: () => state.now,
  });
  const add = async () => {
    const r = await git.worktreeAdd(repo, { root });
    assert.ok(r.ok, r.error);
    return { path: r.worktree as string, branch: r.branch as string };
  };
  const commit = (dir: string, file = 'b.txt', text = 'b\n') => {
    fs.writeFileSync(path.join(dir, file), text);
    at(dir, 'add', file);
    at(dir, 'commit', '--quiet', '-m', `add ${file}`);
  };
  /** A worktree whose one commit main has too. */
  const merged = async (file = 'b.txt') => {
    const wt = await add();
    commit(wt.path, file);
    at(repo, 'merge', '--quiet', '--no-ff', '-m', 'merge', wt.branch);
    return wt;
  };
  const chat = (id: string, folder: string, more: object = {}) => ({
    id,
    folders: [folder],
    held: false,
    deleted: false,
    usedAt: state.now,
    ...more,
  });
  const found = async (wanted: any = ALL) => Object.fromEntries((await rules.survey(root, wanted)).map((i: any) => [i.path, i.rule]));
  return { home, repo, root, at, add, commit, merged, chat, found, state, ledger, rules };
}

/** A world whose project ignores `patterns` too. */
export function ignoring(t: any, patterns: string[]) {
  const w = world(t);
  fs.appendFileSync(path.join(w.repo, '.gitignore'), `${patterns.join('\n')}\n`);
  w.at(w.repo, 'commit', '--quiet', '-am', 'ignore more');
  return w;
}

/** The manual list (Settings > Git) over a world, with no chat open. */
export const manual = () =>
  createCleanup({
    list: async (r: string) => git.listWorktrees(r, true),
    git: run,
    remove: git.removeWorktree,
    adopted: () => null,
    chatFolders: async () => [],
    canonical: git.canonical,
  });

export function running(w: ReturnType<typeof world>, over: object = {}) {
  const seen = { ready: [] as string[], changed: 0, timers: [] as { fn: () => void; ms: number }[], cleared: 0 };
  const settings = { root: w.root as string | null, rules: ALL as unknown, idle: true, low: false, fail: false };
  const runs = createRuns({
    rules: w.rules,
    ledger: w.ledger,
    canonical: git.canonical,
    restorable: (p: string) => !git.restorePlace(p, settings.root).error,
    settings: () => {
      if (settings.fail) throw new Error('no settings');
      return settings;
    },
    idle: () => settings.idle,
    batteryLow: async () => settings.low,
    ready: async (item: any) => void seen.ready.push(item.path),
    changed: () => seen.changed++,
    now: () => w.state.now,
    setTimer: (fn: () => void, ms: number) => seen.timers.push({ fn, ms }),
    clearTimer: () => seen.cleared++,
    ...over,
  });
  return { runs, seen, settings };
}
