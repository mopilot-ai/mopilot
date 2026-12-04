// A terminal agent on a machine: the launch is ssh to the machine, whose login shell changes into the picked folder and runs the agent, quoted so no word of a folder, a command or a destination is read as shell.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fixture } from './support/terminalChatsFixture.ts';

const require = createRequire(import.meta.url);
const { launchFor, launchOf, machineLaunch } = require('../shared/terminalAgents.mjs');
const { register } = require('../electron/app/ipc/terminalChats.cjs');

const users = [
  { id: 'u-mine', label: 'mine', command: 'my-agent --fast' },
  { id: 'u-quoted', label: "it's", command: "echo 'a b' && agent" },
];
/** What the login shell here would run: the words of the command, as sh splits them. */
const words = (command: string) =>
  execFileSync('/bin/sh', ['-c', `for w in ${command}; do printf '%s\\n' "$w"; done`], { encoding: 'utf8' })
    .split('\n')
    .slice(0, -1);

test("a user's command runs on the machine through its login shell, in the folder picked there", {
  skip: process.platform === 'win32',
}, () => {
  const launch = machineLaunch(launchFor('u-mine', users), { name: 'box', target: 'me@box', folder: '/home/me/project' });
  assert.deepEqual(launch, {
    agent: 'u-mine',
    label: 'mine · box',
    argv: null,
    command: launch.command,
    hooks: null,
    resumes: null,
  });
  assert.deepEqual(words(launch.command), ['ssh', '-t', 'me@box', `cd '/home/me/project' && exec "$SHELL" -lc 'my-agent --fast'`]);
  // a record of it reads back as a launch: a command, never an argv
  assert.deepEqual(launchOf(launch), launch);
});

test('quotes in a folder or a command, a port in the destination and no folder at all', { skip: process.platform === 'win32' }, () => {
  const quoted = machineLaunch(launchFor('u-quoted', users), { name: 'box', target: 'me@box:2222', folder: "/tmp/it's here" });
  const [ssh, t, p, port, target, there] = words(quoted.command);
  assert.deepEqual([ssh, t, p, port, target], ['ssh', '-t', '-p', '2222', 'me@box']);
  // the machine's shell sees the folder and the command as the person wrote them
  assert.equal(there, `cd '/tmp/it'\\''s here' && exec "$SHELL" -lc 'echo '\\''a b'\\'' && agent'`);
  // no folder picked: the login folder
  const home = machineLaunch(launchFor('u-mine', users), { name: 'box', target: 'box', folder: '' });
  assert.deepEqual(words(home.command), ['ssh', '-t', 'box', `exec "$SHELL" -lc 'my-agent --fast'`]);
});

test("a preset's binary and arguments are quoted word by word, and it loses its hooks and resume: neither reaches a machine", {
  skip: process.platform === 'win32',
}, () => {
  const here = launchFor('claude', users, 'session-1');
  assert.equal(here.hooks, 'claude');
  const there = machineLaunch(here, { name: 'box', target: 'box', folder: '/srv' });
  assert.equal(there.hooks, null);
  assert.equal(there.resumes, null);
  assert.equal(there.label, 'Claude Code · box');
  assert.equal(words(there.command).at(-1), `cd '/srv' && exec "$SHELL" -lc ''\\''claude'\\'' '\\''--resume'\\'' '\\''session-1'\\'''`);
});

test('main fixes the machine launch in the record: started through the login shell here, with no hooks and nothing to resume', {
  skip: process.platform === 'win32',
}, () => {
  const f = fixture({ users });
  const machine = { name: 'box', target: 'me@box', folder: '/srv/app' };
  // a preset that has hooks and a session to resume here has neither on a machine
  const view = f.chats.create('terminal:claude:m1', { cwd: '/home/me', resumeId: 'session-1', machine });
  assert.equal(view.label, 'Claude Code · box');
  assert.equal(view.hooks, false);
  assert.equal(view.session, null);
  const rec = f.store.read('terminal:claude:m1');
  assert.equal(rec.launch.argv, null);
  assert.equal(rec.session, null);
  assert.deepEqual(words(rec.launch.command).slice(0, 3), ['ssh', '-t', 'me@box']);
  f.chats.start('terminal:claude:m1');
  assert.deepEqual(f.spawned[0].opts.command, ['/bin/zsh', '-lc', rec.launch.command]);
  assert.equal(f.spawned[0].opts.cwd, '/home/me');
  // a user's command, and no machine at all: the launch here, with the session it resumes
  f.chats.create('terminal:u-mine:m2', { cwd: '/home/me', machine });
  assert.match(f.store.read('terminal:u-mine:m2').launch.command, /^'ssh' '-t' 'me@box' /);
  const here = f.chats.create('terminal:claude:m3', { cwd: '/repo', resumeId: 'session-2', machine: null });
  assert.equal(here.session, 'session-2');
  assert.deepEqual(f.store.read('terminal:claude:m3').launch.argv, ['claude', '--resume', 'session-2']);
  // an agent that is gone makes nothing, machine or not
  assert.throws(() => f.chats.create('terminal:u-gone:m4', { cwd: '/home/me', machine }), /no longer set up/);
});

test('a window names a machine only by an ssh destination and a folder there; anything else makes no terminal', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'term-machine-ipc-'));
  const handlers = new Map<string, Function>();
  const ipc = { handle: (n: string, fn: Function) => handlers.set(n, fn), on: (n: string, fn: Function) => handlers.set(n, fn) };
  const pty = { spawn() {}, write() {}, resize() {}, kill: () => true };
  register(
    ipc,
    {
      app: { getPath: () => userData },
      live: { notifier: { notify() {} }, controller: { viewing: () => false }, chats: { patchMeta() {} } },
      readState: () => ({ prefs: { terminalAgents: [{ id: 'u-a', label: 'Mine', command: 'mine' }] } }),
      broadcastAll() {},
      shellEnv: { which: () => null },
    },
    { pty },
  );
  const create = handlers.get('terminalChats:create')!;
  let n = 0;
  const made = (machine: any) => create({}, `terminal:u-a:${n++}`, { cwd: userData, machine });
  const refused = { ok: false, error: 'That machine cannot run a terminal chat.' };
  const ok = await made({ name: 'box', target: 'me@box:2222', folder: '/srv/app', extra: 'dropped' });
  assert.equal(ok.ok, true);
  assert.equal(ok.view.label, 'Mine · box');
  // the login folder
  assert.equal((await made({ name: 'box', target: 'box', folder: '' })).ok, true);
  // no machine named: a terminal here
  assert.equal((await made(undefined)).view.label, 'Mine');
  // a destination ssh would read as an option or as more than one word, a folder that is no absolute path, and fields of the wrong kind
  for (const machine of [
    { name: 'box', target: '-oProxyCommand=evil', folder: '/srv' },
    { name: 'box', target: 'box; rm -rf /', folder: '/srv' },
    { name: 'box', target: 'box', folder: 'relative' },
    { name: 'box', target: 'box', folder: 7 },
    { name: 'box', target: 5, folder: '/srv' },
    { name: 7, target: 'box', folder: '/srv' },
    'box',
  ])
    assert.deepEqual(await made(machine), refused, JSON.stringify(machine));
});
