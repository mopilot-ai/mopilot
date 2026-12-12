// electron/platform/worktreeAgentEnv.cjs: a managed worktree's variables for Claude Code sessions and Codex threads.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, assert, setup, settle, thread } from './support/codex-adapter/fixture.ts';

const require = createRequire(import.meta.url);
const git = require('../electron/platform/git.cjs');
const flags = require('../electron/platform/flags.cjs');
const { FLAG, sessionEnvFor, codexThreadEnv, needsFolderFor } = require('../electron/platform/worktreeAgentEnv.cjs');
const { outgoingRequest } = require('../electron/harness/codexOutgoing.cjs');

/** The flag, switched for one test. */
const flag = (t: any, on: boolean) => t.mock.method(flags, 'isEnabled', (key: string) => key === FLAG && on);

/** A managed worktree of a real repository, under a temporary home and root only. */
async function worktree(t: any) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wtagent-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => home);
  const repo = path.join(home, 'src', 'app');
  fs.mkdirSync(repo, { recursive: true });
  const run = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: repo });
  run('init', '--quiet', '--initial-branch=trunk');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a');
  run('add', '.');
  run('commit', '--quiet', '-m', 'first');
  const made = await git.worktreeAdd(repo, { root: path.join(home, 'trees') });
  assert.equal(made.ok, true);
  return { home, repo, dir: made.worktree as string };
}

test('with no folder lookup set, as in the Host process, nothing is added', (t) => {
  const fresh = createRequire(import.meta.url);
  delete fresh.cache[fresh.resolve('../electron/platform/worktreeAgentEnv.cjs')];
  const alone = fresh('../electron/platform/worktreeAgentEnv.cjs');
  flag(t, true);
  assert.deepEqual(alone.sessionEnvFor({ A: '1', MOPILOT_PORT: 'kept' }, '/x'), { A: '1', MOPILOT_PORT: 'kept' });
  assert.deepEqual(alone.codexThreadEnv({ cwd: '/x' }, '/x'), { cwd: '/x' });
});

test('off, a session environment and a thread request are left as they were', async (t) => {
  const { dir } = await worktree(t);
  flag(t, false);
  const env = { A: '1', MOPILOT_PORT: 'stale' };
  assert.equal(sessionEnvFor(env, dir), env);
  assert.equal(sessionEnvFor(undefined, dir), undefined);
  const params = { cwd: dir };
  assert.equal(codexThreadEnv(params, dir), params);
  assert.equal(needsFolderFor(null), false);
});

test('a Claude session in a worktree gets its variables; elsewhere inherited ones are removed', async (t) => {
  const { dir, repo, home } = await worktree(t);
  flag(t, true);
  const inside = sessionEnvFor({ A: '1', MOPILOT_ROOT_PATH: '/stale' }, dir)!;
  assert.equal(inside.A, '1');
  assert.equal(inside.MOPILOT_ROOT_PATH, repo);
  assert.equal(inside.CONDUCTOR_WORKSPACE_PATH, dir);
  assert.match(inside.MOPILOT_PORT!, /^4\d{4}$/);
  const outside = sessionEnvFor({ A: '1', MOPILOT_PORT: '42000', CONDUCTOR_PORT: '42000' }, home)!;
  assert.deepEqual(outside, { A: '1' });
  // no environment of its own means the app's, which is copied and never changed
  const own = sessionEnvFor(undefined, dir)!;
  assert.notEqual(own, process.env);
  assert.equal(own.PATH, process.env.PATH);
  assert.equal(own.MOPILOT_WORKSPACE_PATH, dir);
  assert.equal(sessionEnvFor({ A: '1' }, undefined)!.MOPILOT_PORT, undefined);
});

test("a Codex thread in a worktree sets one variable per key and keeps the caller's own", async (t) => {
  const { dir, repo, home } = await worktree(t);
  flag(t, true);
  const params = { cwd: dir, config: { model: 'm', 'shell_environment_policy.set.MOPILOT_PORT': '9999' } };
  const out = codexThreadEnv(params, dir);
  assert.equal(out.config.model, 'm');
  assert.equal(out.config['shell_environment_policy.set.MOPILOT_ROOT_PATH'], repo);
  assert.equal(out.config['shell_environment_policy.set.CONDUCTOR_WORKSPACE_PATH'], dir);
  assert.equal(out.config['shell_environment_policy.set.MOPILOT_PORT'], '9999');
  assert.equal(Object.keys(params.config).length, 2, 'the request given is not changed');
  assert.equal(codexThreadEnv({ cwd: home }, home).config, undefined);
  assert.equal(codexThreadEnv(undefined, null), undefined);
  assert.ok(codexThreadEnv(undefined, dir).config);
  assert.equal(needsFolderFor(null), true);
  assert.equal(needsFolderFor('/known'), false);
});

test('start, resume and fork carry the thread folder: named in the request, else as the app-server told us', async (t) => {
  const { dir } = await worktree(t);
  flag(t, true);
  const adapter = {
    server: {},
    threadProvider: () => null,
    keptProviders: () => [],
    userTrust: {},
    tools: null,
    cwdOf: (id: string) => (id === 'here' ? dir : null),
  };
  const send = (method: string, params: any) => outgoingRequest(adapter, { id: '1', method, params }, false, () => {}).params;
  const key = 'shell_environment_policy.set.MOPILOT_WORKSPACE_PATH';
  assert.equal(send('thread/start', { cwd: dir }).config[key], dir);
  assert.equal(send('thread/resume', { threadId: 'here' }).config[key], dir);
  assert.equal(send('thread/fork', { threadId: 'here' }).config[key], dir);
  assert.equal(send('thread/resume', { threadId: 'unknown' }).config?.[key], undefined);
  assert.equal(send('turn/start', { cwd: dir }).config, undefined);
});

test("a resume after a restart reads the thread's folder first, so its commands still get the variables", async (t) => {
  const { dir } = await worktree(t);
  flag(t, true);
  const { a, server } = setup({
    'thread/read': (p) => ({ thread: thread(p.threadId, { cwd: dir }) }),
    'thread/resume': (p) => ({ thread: thread(p.threadId, { cwd: dir }) }),
  });
  await a.resume('after-restart');
  await settle();
  const methods = server.methods().filter((m) => m.startsWith('thread/'));
  assert.deepEqual(methods.slice(0, 2), ['thread/read', 'thread/resume']);
  const resumed = server.sent.find((m) => m.method === 'thread/resume');
  assert.equal(resumed.params.config['shell_environment_policy.set.MOPILOT_WORKSPACE_PATH'], dir);
});

test("a fork of a thread this run hasn't seen reads the parent's folder first", async (t) => {
  const { dir } = await worktree(t);
  flag(t, true);
  const { a, server } = setup({
    'thread/read': (p) => ({ thread: thread(p.threadId, { cwd: dir }) }),
    'thread/fork': () => ({ thread: thread('child', { cwd: dir }) }),
  });
  await a.fork({ threadId: 'parent', ephemeral: true });
  await settle();
  const sent = server.sent.find((m) => m.method === 'thread/fork');
  assert.equal(sent.params.config['shell_environment_policy.set.MOPILOT_WORKSPACE_PATH'], dir);
  assert.ok(server.methods().indexOf('thread/read') < server.methods().indexOf('thread/fork'));
  // a known folder, or one the fork names, asks nothing more
  await a.fork({ threadId: 'parent', ephemeral: true });
  await a.fork({ threadId: 'other', cwd: dir, ephemeral: true });
  await settle();
  assert.equal(server.methods().filter((m) => m === 'thread/read').length, 1);
});
