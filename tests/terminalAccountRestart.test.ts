// electron/harness/terminal/accountRestart.cjs: which terminals are on an old account, and restarting them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { KEY, fixture } from './support/terminalChatsFixture.ts';

const require = createRequire(import.meta.url);

const { oldAccount, restartOnAccount } = require('../electron/harness/terminal/accountRestart.cjs');

/** A fixture whose picked account is `account.name`; `has` says which sessions each account can resume. */
function accounts(has: (account: string, id: string) => boolean = () => true, spawnThrows?: () => boolean) {
  const account = { name: 'a', broken: false };
  const f = fixture({
    env: (agent): Record<string, string> => {
      if (account.broken) throw new Error('unreadable');
      return agent === 'claude' ? { CLAUDE_CONFIG_DIR: account.name } : {};
    },
    resumable: (_agent, id) => has(account.name, id),
  });
  if (spawnThrows) {
    const spawn = f.chats.o.pty.spawn;
    f.chats.o.pty.spawn = (...a: [string, any, any]) => {
      if (spawnThrows()) throw new Error('ENOENT');
      spawn(...a);
    };
  }
  return { f, account };
}
const none = { count: 0, working: 0, startOver: 0 };

test('after an account switch the running terminals on this Mac count as old, and restart resumed at their size', () => {
  const { f, account } = accounts();
  f.chats.create(KEY, { cwd: '/repo' });
  f.chats.create('terminal:claude:ssh', { cwd: '/repo', machine: { name: 'm', target: 'me@m', folder: '/r' } });
  f.chats.create('terminal:aider:a', { cwd: '/repo' });
  for (const k of [KEY, 'terminal:claude:ssh', 'terminal:aider:a']) f.chats.start(k, { cols: 90, rows: 20 });
  f.spawned[0].handlers.onData('before');
  f.events({ hook_event_name: 'UserPromptSubmit', session_id: 'abc' });
  f.timers.run();
  assert.deepEqual(oldAccount(f.chats, 'claude'), none);
  account.name = 'b';
  assert.deepEqual(oldAccount(f.chats, 'claude'), { count: 1, working: 1, startOver: 0 });
  assert.deepEqual(oldAccount(f.chats, 'aider'), none);
  // unreadable: none, and nothing restarts
  account.broken = true;
  assert.deepEqual(oldAccount(f.chats, 'claude'), none);
  assert.deepEqual(restartOnAccount(f.chats, 'claude'), { restarted: 0, error: null });
  account.broken = false;
  // switched back before the click: nothing
  account.name = 'a';
  assert.deepEqual(restartOnAccount(f.chats, 'claude'), { restarted: 0, error: null });
  account.name = 'b';
  const notes = f.notes.length;
  assert.deepEqual(restartOnAccount(f.chats, 'claude'), { restarted: 1, error: null });
  const again = f.spawned.at(-1)!;
  assert.deepEqual(again.opts.command.slice(0, 3), ['claude', '--resume', 'abc']);
  assert.deepEqual([again.opts.cols, again.opts.rows, again.opts.env.CLAUDE_CONFIG_DIR], [90, 20, 'b']);
  assert.deepEqual(f.killed, [`terminal-chat:${KEY}`]);
  // the killed run's late exit is not said, its output stays
  f.spawned[0].handlers.onExit({ exitCode: 1, killed: true });
  assert.equal(f.notes.length, notes);
  assert.equal(f.chats.view(KEY).process, 'running');
  assert.match(f.chats.attach(KEY).output, /^before\r\n/);
  // a second click restarts nothing
  assert.deepEqual(restartOnAccount(f.chats, 'claude'), { restarted: 0, error: null });
});

test('a conversation the new account does not have starts over, without the launch’s resume arguments', () => {
  const { f, account } = accounts((name) => name === 'a');
  f.chats.create(KEY, { cwd: '/repo', resumeId: 'old-session' });
  f.chats.start(KEY);
  account.name = 'b';
  assert.deepEqual(oldAccount(f.chats, 'claude'), { count: 1, working: 0, startOver: 1 });
  assert.equal(restartOnAccount(f.chats, 'claude').restarted, 1);
  assert.ok(!f.spawned[1].opts.command.includes('old-session'));
  assert.deepEqual([f.store.read(KEY).session, f.store.read(KEY).launch.resumes], [null, null]);
});

test('a launch that reopens the current conversation keeps its arguments', () => {
  const { f, account } = accounts();
  f.chats.create(KEY, { cwd: '/repo', resumeId: 'same' });
  f.chats.start(KEY);
  account.name = 'b';
  restartOnAccount(f.chats, 'claude');
  assert.deepEqual(f.spawned[1].opts.command.slice(0, 3), ['claude', '--resume', 'same']);
  assert.equal(f.store.read(KEY).launch.resumes, 'same');
});

test('one that cannot start says why and the rest restart; stopped and deleted ones are skipped', () => {
  let fail = false;
  let first = true;
  const { f, account } = accounts(undefined, () => fail && first && !(first = false));
  const keys = ['terminal:claude:1', 'terminal:claude:2', 'terminal:claude:3', 'terminal:claude:4'];
  for (const k of keys) {
    f.chats.create(k, { cwd: '/repo' });
    f.chats.start(k);
  }
  account.name = 'b';
  f.chats.stop(keys[2]);
  f.chats.remove(keys[3]);
  fail = true;
  const r = restartOnAccount(f.chats, 'claude');
  assert.equal(r.restarted, 1);
  assert.match(r.error, /couldn't start/);
  assert.equal(f.chats.view(keys[0]).process, 'exited');
  assert.equal(f.chats.view(keys[1]).process, 'running');
  // something thrown on the way is said too
  account.name = 'c';
  f.chats.o.scripts = () => {
    throw new Error('no hooks folder');
  };
  assert.deepEqual(restartOnAccount(f.chats, 'claude'), { restarted: 0, error: 'No hooks folder.' });
});

test('a Codex terminal whose first turn has not completed has no thread to reopen, so it is said to start over', () => {
  const account = { name: 'a' };
  const f = fixture({ env: () => ({ CODEX_HOME: account.name }), resumable: () => true });
  const key = 'terminal:codex:c1';
  f.chats.create(key, { cwd: '/repo' });
  f.chats.start(key);
  f.chats.write(key, 'a long first task\r');
  account.name = 'b';
  assert.deepEqual(oldAccount(f.chats, 'codex'), { count: 1, working: 1, startOver: 1 });
  assert.equal(restartOnAccount(f.chats, 'codex').restarted, 1);
  assert.ok(!f.spawned[1].opts.command.includes('resume'));
});

test('a session the hooks named since the last poll is read before the count', () => {
  const { f, account } = accounts();
  f.chats.create(KEY, { cwd: '/repo' });
  f.chats.start(KEY);
  account.name = 'b';
  f.events({ hook_event_name: 'SessionStart', session_id: 'just-named' });
  assert.deepEqual(oldAccount(f.chats, 'claude'), { count: 1, working: 0, startOver: 0 });
});

test('with no account reader nothing is old, and a restart with output still to save keeps it', () => {
  const plain = fixture();
  plain.chats.create(KEY, { cwd: '/repo' });
  plain.chats.start(KEY);
  assert.deepEqual(oldAccount(plain.chats, 'claude'), none);
  const { f, account } = accounts();
  f.chats.create(KEY, { cwd: '/repo' });
  f.chats.start(KEY);
  f.spawned[0].handlers.onData('unsaved');
  account.name = 'b';
  assert.equal(restartOnAccount(f.chats, 'claude').restarted, 1);
  assert.match(f.chats.attach(KEY).output, /^unsaved/);
});
