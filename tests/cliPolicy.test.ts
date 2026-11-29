// The `mopilot` command line's exposure policy (electron/cli/policy.cjs): each command maps onto one remote method the
// CLI client may call or one registry tool, its params come only from an allow-list, and nothing reaches an approval,
// a permission or a method the remote service keeps from the command line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { COMMANDS, NEVER, CliError, plan } = require('../electron/cli/policy.cjs');
const { RemoteService } = require('../electron/remote/service.cjs');
const { CLI_METHODS } = require('../electron/remote/cliMethods.cjs');

const refused = (fn: () => unknown, code: string, message?: RegExp) =>
  assert.throws(fn, (e: any) => e instanceof CliError && e.code === code && (!message || message.test(e.message)));

test('every remote command names a method the CLI client may call, and none is on the never list', () => {
  const svc = new RemoteService({ ops: {} });
  for (const [name, def] of Object.entries<any>(COMMANDS)) {
    if (def.via !== 'remote') continue;
    assert.ok(CLI_METHODS.has(def.method), `${name} → ${def.method}`);
    assert.equal(svc.permitted({ kind: 'cli' }, def.method), true);
    assert.ok(!NEVER.methods.includes(def.method), name);
  }
  for (const m of NEVER.methods) assert.equal(svc.permitted({ kind: 'cli' }, m), false, m);
  // MoMo's methods and the phone's own stay closed to the command line
  assert.equal(svc.permitted({ kind: 'cli' }, 'momo.chat.send'), false);
  assert.equal(svc.permitted({ kind: 'cli' }, 'chat.follow'), false);
});

test('every tool command names a tool, never one on the never list, whatever its arguments', () => {
  for (const [name, def] of Object.entries<any>(COMMANDS)) {
    if (def.via !== 'tool') continue;
    for (const args of [{}, { url: 'https://github.com/o/r/pull/1' }]) assert.ok(!NEVER.tools.includes(def.tool(args)), name);
  }
});

test('remote commands build their params from the allow-list only', () => {
  assert.deepEqual(plan('chat.new', { harness: 'codex', text: 'hi', project: 'p1', model: 'm', effort: 'high', worktree: true }), {
    via: 'remote',
    command: 'chat.new',
    method: 'chat.start',
    params: { harness: 'codex', text: 'hi', projectId: 'p1', model: 'm', effort: 'high', worktree: true },
  });
  assert.deepEqual(plan('chat.new', { harness: 'claude', text: 'hi', worktree: false }).params, {
    harness: 'claude',
    text: 'hi',
    projectId: null,
  });
  assert.deepEqual(plan('chat.list', {}).params, {});
  assert.deepEqual(plan('chat.list', { limit: 5, offset: 10, archived: true }).params, { limit: 5, offset: 10, archived: true });
  assert.deepEqual(plan('chat.send', { chat: 'c1', text: 'go', model: null }).params, { chatId: 'c1', text: 'go' });
  assert.deepEqual(plan('chat.stop', { chat: 'c1' }).params, { chatId: 'c1' });
  assert.deepEqual(plan('chat.archive', { chat: 'c1' }).params, { chatId: 'c1', archived: true });
  assert.deepEqual(plan('chat.archive', { chat: 'c1', restore: true }).params, { chatId: 'c1', archived: false });
  assert.deepEqual(plan('open', { chat: 'c1' }), { via: 'remote', command: 'open', method: 'chat.open', params: { chatId: 'c1' } });
  assert.deepEqual(plan('chat.list', undefined).params, {});
});

test('tool commands run for the chat they name, with the tool’s own argument names', () => {
  assert.deepEqual(plan('session.list', { chat: 'c1' }), {
    via: 'tool',
    command: 'session.list',
    chatId: 'c1',
    tool: 'list_sessions',
    args: {},
  });
  assert.deepEqual(plan('worktree.list', { chat: 'c1', refresh: true }).args, { refresh: true });
  assert.deepEqual(plan('worktree.list', { chat: 'c1' }).args, {});
  const clean = plan('worktree.clean', { chat: 'c1', 'older-than-days': 3, 'include-uncommitted': true });
  assert.equal(clean.tool, 'clean_up_worktrees');
  assert.deepEqual(clean.args, { older_than_days: 3, include_uncommitted: true });
  const run = plan('terminal.run', { chat: 'c1', command: 'npm test', tab: 't1', cwd: '/w' });
  assert.equal(run.tool, 'run_in_terminal');
  assert.deepEqual(run.args, { command: 'npm test', tab_id: 't1', cwd: '/w' });
  const read = plan('terminal.read', { chat: 'c1', tab: 't1', lines: 50, wait: 2000 });
  assert.equal(read.tool, 'read_terminal');
  assert.deepEqual(read.args, { tab_id: 't1', lines: 50, wait_for_output_ms: 2000 });
  assert.deepEqual(plan('pr.monitor', { chat: 'c1' }), {
    via: 'tool',
    command: 'pr.monitor',
    chatId: 'c1',
    tool: 'get_pr_monitor',
    args: {},
  });
  const set = plan('pr.monitor', { chat: 'c1', url: 'https://github.com/o/r/pull/2', 'auto-fix': true, 'address-comments': false });
  assert.equal(set.tool, 'set_pr_monitor');
  assert.deepEqual(set.args, { url: 'https://github.com/o/r/pull/2', autoFix: true, addressComments: false });
});

test('an unknown command, an argument the command does not take, and badly typed values are refused', () => {
  refused(() => plan('card.answer', {}), 'not_exposed', /Unknown command: card\.answer/);
  refused(() => plan(7, {}), 'not_exposed');
  refused(() => plan('toString', {}), 'not_exposed');
  refused(() => plan('chat.list', []), 'bad_args', /object/);
  refused(() => plan('chat.list', 'x'), 'bad_args');
  // a permission, an account or a native id is no argument of any command
  refused(() => plan('chat.new', { harness: 'codex', text: 'x', permission: 'full-access' }), 'bad_args', /--permission/);
  refused(() => plan('chat.send', { chat: 'c1', text: 'x', sendId: 's' }), 'bad_args');
  refused(() => plan('session.list', { chat: 'c1', linked: true }), 'bad_args');
  refused(() => plan('chat.new', { text: 'x' }), 'bad_args', /Missing --harness/);
  refused(() => plan('chat.new', { harness: 'codex', text: '   ' }), 'bad_args', /--text must be text/);
  refused(() => plan('chat.new', { harness: 1, text: 'x' }), 'bad_args');
  refused(() => plan('chat.new', { harness: 'codex', text: 'x'.repeat(100_001) }), 'bad_args', /too long/);
  refused(() => plan('chat.new', { harness: 'codex', text: 'x', worktree: 'yes' }), 'bad_args', /takes no value/);
  refused(() => plan('chat.list', { limit: 0 }), 'bad_args', /1 to 200/);
  refused(() => plan('chat.list', { limit: 1.5 }), 'bad_args');
  refused(() => plan('chat.list', { offset: 10_001 }), 'bad_args');
  refused(() => plan('chat.stop', {}), 'bad_args', /Missing --chat/);
  refused(() => plan('chat.stop', { chat: 'a\nb' }), 'bad_args', /chat id/);
  refused(() => plan('session.list', {}), 'bad_args', /Missing --chat/);
  refused(() => plan('pr.monitor', { chat: 'c1', 'auto-fix': true }), 'bad_args', /need --url/);
  refused(() => plan('pr.monitor', { chat: 'c1', 'address-comments': true }), 'bad_args', /need --url/);
});
