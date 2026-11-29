// electron/app/ipc/terminalChats.cjs: the agents a new terminal chat can run, the IPC every window shares, and what a
// window may name when it makes a terminal (only its folder).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { register, agentsOffered } = require('../electron/app/ipc/terminalChats.cjs');

function fixture() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'term-ipc-'));
  const handlers = new Map<string, Function>();
  const ipc = { handle: (n: string, fn: Function) => handlers.set(n, fn), on: (n: string, fn: Function) => handlers.set(n, fn) };
  const spawned: any[] = [];
  const pty = { spawn: (...a: any[]) => spawned.push(a), write() {}, resize() {}, kill: () => true };
  const notes: any[] = [];
  const meta: any[] = [];
  const live: any = {
    notifier: { notify: (...a: any[]) => notes.push(a) },
    controller: { viewing: () => false },
    chats: { patchMeta: (...a: any[]) => meta.push(a) },
  };
  const prefs = { terminalAgents: [{ id: 'u-a', label: 'Mine', command: 'mine' }] };
  const chats = register(
    ipc,
    {
      app: { getPath: () => userData },
      live,
      readState: () => ({ prefs }),
      broadcastAll() {},
      shellEnv: { which: (b: string) => (b === 'aider' ? '/bin/aider' : null) },
    },
    { pty },
  );
  return { userData, handlers, chats, live, spawned, notes, meta };
}

test('by default a terminal runs in the platform pty', () => {
  const ipc = { handle() {}, on() {} };
  const live: any = {};
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'term-ipc-'));
  const chats = register(ipc, { app: { getPath: () => userData }, live, readState: () => null, broadcastAll() {}, shellEnv: {} });
  assert.equal(chats.o.pty, require('../electron/platform/pty.cjs'));
  assert.deepEqual(chats.list(), []);
});

test('the agents offered: every preset, found on PATH or not, and the user’s own commands', () => {
  const list = agentsOffered((b: string) => (b === 'claude' ? '/bin/claude' : null), [{ id: 'u-a', label: 'Mine', command: 'mine' }]);
  assert.deepEqual(
    list.find((a: any) => a.id === 'claude'),
    { id: 'claude', label: 'Claude Code', preset: true, command: 'claude', found: true, hooks: 'claude', resume: true },
  );
  assert.equal(list.find((a: any) => a.id === 'aider').found, false);
  assert.deepEqual(list.at(-1), { id: 'u-a', label: 'Mine', preset: false, command: 'mine', found: true, hooks: null, resume: false });
});

test('a window makes a terminal in an existing folder only, and drives it through main', async () => {
  const f = fixture();
  assert.equal(f.live.terminalChats, f.chats);
  const agents = await f.handlers.get('terminalChats:agents')!();
  assert.equal(agents.find((a: any) => a.id === 'aider').found, true);
  const create = f.handlers.get('terminalChats:create')!;
  assert.deepEqual(await create({}, 'terminal:aider:a', { cwd: 'relative' }), { ok: false, error: 'That folder is not there any more.' });
  assert.deepEqual(await create({}, 'terminal:aider:a', { cwd: path.join(f.userData, 'none') }), {
    ok: false,
    error: 'That folder is not there any more.',
  });
  assert.deepEqual(await create({}, 'terminal:aider:a', null), { ok: false, error: 'That folder is not there any more.' });
  // a window can't name the chat a terminal belongs to, or what it resumes
  const made = await create({}, 'terminal:aider:a', { cwd: f.userData, chatId: 'claude:other', resumeId: 'x' });
  assert.equal(made.ok, true);
  assert.equal(made.view.chatId, 'terminal:aider:a');
  assert.equal(made.view.session, null);
  const bad = await create({}, 'acp:kimi:x', { cwd: f.userData });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /not a terminal chat/);
  assert.equal((await f.handlers.get('terminalChats:list')!()).length, 1);
  assert.equal((await f.handlers.get('terminalChats:start')!({}, 'terminal:aider:a')).ok, true);
  assert.equal((await f.handlers.get('terminalChats:start')!({}, 'terminal:aider:a', { cols: 10 })).ok, true);
  assert.equal(f.spawned.length, 1);
  f.handlers.get('terminalChats:write')!({}, 'terminal:aider:a', 'x');
  f.handlers.get('terminalChats:resize')!({}, 'terminal:aider:a', 10, 5);
  assert.equal((await f.handlers.get('terminalChats:attach')!({}, 'terminal:aider:a')).output, '');
  assert.equal(await f.handlers.get('terminalChats:rename')!({}, 'terminal:aider:a', 'T'), true);
  assert.equal(await f.handlers.get('terminalChats:rename')!({}, 'terminal:aider:a', undefined), true);
  // its end is said, and marked unread for nobody watching; a mark that fails is noted
  f.live.chats.patchMeta = () => {
    throw new Error('read-only');
  };
  f.spawned[0][2].onExit({ exitCode: 0, killed: false });
  assert.equal(f.notes[0][0], 'turn');
  f.live.chats = undefined;
  f.live.controller = undefined;
  f.live.notifier = undefined;
  await f.handlers.get('terminalChats:start')!({}, 'terminal:aider:a');
  f.spawned[1][2].onExit({ exitCode: 0, killed: false });
  assert.equal(await f.handlers.get('terminalChats:stop')!({}, 'terminal:aider:a'), false);
  // the hook scripts are written once, where the user's data is
  f.chats.create('terminal:claude:c', { cwd: f.userData });
  f.chats.start('terminal:claude:c');
  f.chats.start('terminal:claude:c');
  assert.ok(fs.existsSync(path.join(f.userData, 'terminal-hooks', 'terminal-hook.sh')));
  assert.equal(typeof f.chats.o.shell(), 'string');
  // its hook poll ends with it
  f.chats.closeAll();
});
