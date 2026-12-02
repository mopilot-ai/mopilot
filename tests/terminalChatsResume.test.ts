// electron/harness/terminal/chats.cjs: a terminal agent starts on the account MoPilot picked, and resumes only a conversation
// it really has (docs/terminal-chats.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEY, fixture } from './support/terminalChatsFixture.ts';

test('an agent starts on the account MoPilot picked for it; a failure to read it starts the agent on its own login', () => {
  const seen: string[] = [];
  const f = fixture({
    env: (agent) => {
      seen.push(agent);
      return { CLAUDE_CONFIG_DIR: '/accounts/work' };
    },
  });
  f.chats.create(KEY, { cwd: f.dir });
  assert.equal(f.chats.start(KEY).ok, true);
  assert.deepEqual(seen, ['claude']);
  assert.equal(f.spawned[0].opts.env.CLAUDE_CONFIG_DIR, '/accounts/work');
  assert.ok(f.spawned[0].opts.env.MOPILOT_TERMINAL_EVENTS);
  const broken = fixture({
    env: () => {
      throw new Error('accounts not loaded');
    },
  });
  broken.chats.create(KEY, { cwd: broken.dir });
  assert.equal(broken.chats.start(KEY).ok, true);
  assert.equal(broken.spawned[0].opts.env.CLAUDE_CONFIG_DIR, undefined);
  assert.ok(broken.spawned[0].opts.env.MOPILOT_TERMINAL_EVENTS);
});

test('Resume is offered only for the conversation the agent printed on its way out, and only while it still has it', () => {
  const have = new Set<string>();
  const f = fixture({ resumable: (_agent, id) => have.has(id) });
  f.chats.create(KEY, { cwd: f.dir });
  f.chats.start(KEY);
  // the hooks named a session at start; nothing was said yet, so there is nothing to resume
  f.events({ hook_event_name: 'SessionStart', session_id: 'never-used' });
  f.timers.run();
  f.spawned[0].handlers.onData('\x1b[2mResume this session with:\x1b[0m\r\nclaude --resume real-1\r\n');
  have.add('real-1');
  f.spawned[0].handlers.onExit({ exitCode: 0, killed: false });
  // the CLI's own line wins over the id the hooks named
  assert.equal(f.chats.view(KEY).session, 'real-1');
  assert.equal(f.chats.view(KEY).resumable, true);
  // an agent that printed nothing keeps the hooks' id, which is no conversation
  f.chats.start(KEY);
  f.events({ hook_event_name: 'SessionStart', session_id: 'never-used' });
  f.timers.run();
  f.spawned[1].handlers.onExit({ exitCode: 0, killed: false });
  assert.equal(f.chats.view(KEY).session, 'never-used');
  assert.equal(f.chats.view(KEY).resumable, false);
  // a lookup that fails is no resume either
  const broken = fixture({
    resumable: () => {
      throw new Error('disk');
    },
  });
  broken.chats.create(KEY, { cwd: broken.dir });
  broken.chats.start(KEY);
  broken.events({ hook_event_name: 'SessionStart', session_id: 's' });
  broken.timers.run();
  broken.spawned[0].handlers.onExit({ exitCode: 0, killed: false });
  assert.equal(broken.chats.view(KEY).resumable, false);
  // without a lookup, a session the hooks named is taken as resumable for an agent with hooks
  const plain = fixture();
  plain.chats.create(KEY, { cwd: plain.dir });
  plain.chats.start(KEY);
  plain.events({ hook_event_name: 'SessionStart', session_id: 's' });
  plain.timers.run();
  plain.spawned[0].handlers.onExit({ exitCode: 0, killed: false });
  assert.equal(plain.chats.view(KEY).resumable, true);
});

test('a resume that fails at once starts a new conversation in the same terminal, with the failure wiped from the screen', () => {
  const f = fixture();
  f.chats.create(KEY, { cwd: f.dir });
  f.chats.start(KEY, { cols: 90, rows: 30 });
  f.events({ hook_event_name: 'SessionStart', session_id: 'gone' });
  f.timers.run();
  f.spawned[0].handlers.onExit({ exitCode: 0, killed: false });
  const before = f.notes.length;
  f.chats.start(KEY, { resume: true });
  assert.deepEqual(f.spawned[1].opts.command.slice(0, 3), ['claude', '--resume', 'gone']);
  f.spawned[1].handlers.onData('No conversation found with session ID: gone\r\n');
  f.spawned[1].handlers.onExit({ exitCode: 1, killed: false });
  // a third process, with no resume argument, at the size the view had, and no "exited" said about the failed one
  assert.equal(f.spawned.length, 3);
  assert.deepEqual(f.spawned[2].opts.command.slice(0, 2), ['claude', '--settings']);
  assert.equal(f.spawned[2].opts.cols, 90);
  assert.equal(f.chats.view(KEY).process, 'running');
  assert.equal(f.chats.view(KEY).session, null);
  assert.equal(f.notes.length, before);
  f.flushTick();
  const out = f.sent
    .filter((s) => s.channel === 'terminalChats:data')
    .map((s) => s.payload.data)
    .join('');
  assert.ok(out.endsWith('\x1b[2J\x1b[3J\x1b[H'));
  // a resume that ran for a while and then failed is an ordinary exit, and one that ended well is not a failure
  f.spawned[2].handlers.onExit({ exitCode: 0, killed: false });
  f.chats.applyEvent(f.chats.live.get(KEY), {
    status: null,
    session: 'real',
    message: null,
  });
  f.chats.start(KEY, { resume: true });
  f.tick(60000);
  f.spawned[3].handlers.onExit({ exitCode: 1, killed: false });
  assert.equal(f.spawned.length, 4);
  assert.equal(f.chats.view(KEY).process, 'exited');
  // quitting is no failed resume either
  f.chats.applyEvent(f.chats.live.get(KEY), {
    status: null,
    session: 'real',
    message: null,
  });
  f.chats.start(KEY, { resume: true });
  f.chats.closeAll();
  f.spawned[4].handlers.onExit({ exitCode: 1, killed: true });
  assert.equal(f.spawned.length, 5);
});
