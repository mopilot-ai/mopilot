// electron/app/terminalGuard.cjs: closing a window or quitting asks before it ends a command a terminal runs.
import { after, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { loadMain, unloadMain } from './support/electron-main-harness.ts';

const { createTerminalGuard, QUESTION } = createRequire(import.meta.url)('../electron/app/terminalGuard.cjs');

after(unloadMain);

function harness() {
  const state = { running: new Set<number>(), leaving: false, confirm: undefined as string | undefined, answer: 1 };
  const asked: unknown[] = [];
  const guard = createTerminalGuard({
    dialog: { showMessageBoxSync: (...args: any[]) => (asked.push(args.at(-1).message), state.answer) },
    pty: { runningIn: (id?: number) => (id === undefined ? state.running.size > 0 : state.running.has(id)) },
    leaving: () => state.leaving,
    confirmClose: () => state.confirm,
  });
  const win = Object.assign(new EventEmitter(), { webContents: { id: 7 } });
  guard.watch(win);
  const close = () => {
    let kept = false;
    win.emit('close', { preventDefault: () => (kept = true) });
    return kept;
  };
  return { state, asked, guard, close };
}

test('a window with a running command stays on Cancel and closes on Close', () => {
  const { state, asked, close } = harness();
  state.running.add(8);
  assert.equal(close(), false, 'another window’s command is not this one’s');
  state.running.add(7);
  assert.equal(close(), true);
  state.answer = 0;
  assert.equal(close(), false);
  assert.deepEqual(asked, [QUESTION, QUESTION]);
});

test('quitting asks once for every window, and not for an exit under way or with the question turned off', () => {
  const { state, asked, guard, close } = harness();
  assert.equal(guard.mayQuit(), true);
  state.running.add(7);
  assert.equal(guard.mayQuit(), false);
  state.leaving = true;
  assert.equal(guard.mayQuit(), true);
  assert.equal(close(), false);
  state.leaving = false;
  state.confirm = 'never';
  assert.equal(guard.mayQuit(), true);
  assert.equal(asked.length, 1);
});

test('the app asks before a quit ends a running command: Cancel stays, Close goes on to the exit gate, and never asks nothing', async () => {
  const h = await loadMain();
  await h.ready();
  const gate = h.inst.exitGate[0];
  gate.request = mock.fn(async () => false);
  h.mod('platform/pty.cjs').runningIn.mock.mockImplementation(() => true);
  let answer = 1;
  const ask = mock.fn(() => answer);
  h.electron.dialog.showMessageBoxSync = ask;
  const quit = { preventDefault: mock.fn() };
  h.app.emit('before-quit', quit);
  assert.equal(quit.preventDefault.mock.callCount(), 1);
  assert.equal(gate.request.mock.callCount(), 0, 'kept open: nothing else is asked');
  answer = 0;
  h.app.emit('before-quit', quit);
  assert.equal(gate.request.mock.callCount(), 1);
  h.writeState({ prefs: { confirmClose: 'never' } });
  h.app.emit('before-quit', quit);
  assert.equal(ask.mock.callCount(), 2);
});
