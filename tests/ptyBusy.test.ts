// A terminal counts as busy while its foreground process is not the shell it started (electron/platform/pty.cjs busy()).
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';

const procs: any[] = [];
const fakePty = {
  spawn(file: string) {
    const p: any = {
      pid: 1,
      file,
      process: undefined,
      kill: () => p.exit?.({ exitCode: 0 }),
      onData: () => {},
      write: () => {},
      onExit: (f: any) => (p.exit = f),
    };
    procs.push(p);
    return p;
  },
};
mock.module('node-pty', { defaultExport: fakePty, namedExports: fakePty });
const require = createRequire(import.meta.url);
const pty = require('../electron/platform/pty.cjs');

test('an idle shell is not busy; a command in it is; a login shell named -<shell> is the shell', () => {
  assert.equal(pty.busy(), false, 'no terminal');
  // the shell is the user's login shell (zsh here, bash on a CI runner)
  const shell = path.basename(pty.spawn('t1', { cwd: '/' }).file);
  const p = procs.at(-1);
  assert.equal(pty.busy(), false, 'no foreground process reported');
  for (const [fg, busy] of [
    [shell, false],
    [`/bin/${shell}`, false],
    [`-${shell}`, false],
    ['', false],
    ['node', true],
    ['/usr/bin/sleep', true],
  ] as const) {
    p.process = fg;
    assert.equal(pty.busy(), busy, `${fg} under ${shell}`);
  }
  pty.kill('t1');
  assert.equal(pty.busy(), false, 'gone with the terminal');
});

test('the programs a chat left running are those in terminals where it typed the last command', async () => {
  let shown: string | null = 'c1';
  pty.observe({ shownChat: () => shown });
  const handlers: Record<string, any> = {};
  pty.register({ handle: (n: string, f: any) => (handlers[n] = f), on: (n: string, f: any) => (handlers[n] = f) });
  const e = { sender: { id: 7, on() {}, once() {}, send() {}, isDestroyed: () => false } };
  const typed = (id: string, chatId: string | null, fg: string) => {
    handlers['platform:pty:spawn'](e, id, { cwd: '/' });
    shown = chatId;
    handlers['platform:pty:write'](e, id, 'run\r');
    procs.at(-1).process = fg;
  };
  typed('a', 'c1', '/usr/local/bin/node');
  typed('b', 'c1', 'node');
  typed('c', 'c2', 'python');
  typed('d', null, 'ruby');
  typed('e', 'c1', '');
  assert.deepEqual(pty.runningFor('c1'), ['node']);
  assert.deepEqual(pty.runningFor('c2'), ['python']);
  assert.deepEqual(pty.runningFor('c3'), []);
  pty.killAll();
  pty.observe({});
});
