// Xterm key interception keeps clear shortcuts out of the PTY and leaves ordinary shell input untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';
import { terminalShortcut } from '../src/lib/terminalShortcuts.ts';
test('clear is intercepted before xterm and exactly one owner handles native menu aliases', () => {
  let clears = 0,
    shellWrites = 0;
  const key = (init: any, bindings = {}, platform = 'darwin') => {
    const event = new window.KeyboardEvent('keydown', { cancelable: true, ...init });
    const pass = terminalShortcut(event as unknown as KeyboardEvent, bindings, () => clears++, platform);
    if (pass) shellWrites++;
    return [pass, event.defaultPrevented];
  };
  assert.deepEqual(key({ key: 'l', code: 'KeyL', ctrlKey: true }), [false, true]);
  assert.equal(clears, 1);
  assert.equal(shellWrites, 0);
  assert.deepEqual(key({ key: 'k', code: 'KeyK', metaKey: true }), [false, true]);
  assert.equal(clears, 1, 'native command owns Cmd+K');
  key({ key: 'l', code: 'KeyL', ctrlKey: true, repeat: true });
  assert.equal(clears, 1);
  key({ key: 'l', code: 'KeyL', ctrlKey: true, isComposing: true });
  key({ key: 'b', code: 'KeyB', ctrlKey: true });
  key({ key: 'x', code: 'KeyX' });
  key({ key: 'Control', code: 'ControlLeft' });
  assert.equal(shellWrites, 4);
  assert.deepEqual(key({ key: 'l', code: 'KeyL', ctrlKey: true }, {}, 'win32'), [false, true]);
  assert.equal(clears, 2);
  key({ key: 'l', code: 'KeyL', ctrlKey: true }, { 'clear-terminal': null });
  assert.equal(shellWrites, 5);
  assert.deepEqual(key({ key: 'a', code: 'KeyA' }, { 'clear-terminal': 'A' }), [true, false]);
  assert.deepEqual(key({ key: 'z', code: 'KeyZ', metaKey: true }, { 'clear-terminal': '⌘Z' }), [true, false]);
  assert.equal(
    terminalShortcut(new window.KeyboardEvent('keyup') as unknown as KeyboardEvent, {}, () => clears++, 'darwin'),
    true,
  );
});

test('split, close and focus keys reach the terminal’s owner by id; a terminal without one keeps them for its shell', () => {
  const ran: string[] = [];
  const press = (init: any, handles?: (id: string) => boolean, platform = 'darwin') =>
    terminalShortcut(
      new window.KeyboardEvent('keydown', { cancelable: true, ...init }) as unknown as KeyboardEvent,
      {},
      (id) => ran.push(id),
      platform,
      handles,
    );
  assert.equal(press({ key: 'd', code: 'KeyD', metaKey: true }), false);
  assert.equal(press({ key: 'w', code: 'KeyW', metaKey: true, shiftKey: true }), false);
  assert.equal(press({ key: ']', code: 'BracketRight', metaKey: true, altKey: true }), false);
  // focus steps repeat while held; a split does not
  assert.equal(press({ key: '[', code: 'BracketLeft', metaKey: true, altKey: true, repeat: true }), false);
  assert.equal(press({ key: 'd', code: 'KeyD', metaKey: true, repeat: true }), false);
  assert.deepEqual(ran, ['split-terminal-right', 'close-terminal-pane', 'next-terminal-pane', 'prev-terminal-pane']);
  // off macOS Ctrl+D is the shell's end of input; Ctrl+Shift+D splits
  ran.length = 0;
  assert.equal(press({ key: 'd', code: 'KeyD', ctrlKey: true }, undefined, 'win32'), true);
  assert.equal(press({ key: 'D', code: 'KeyD', ctrlKey: true, shiftKey: true }, undefined, 'linux'), false);
  assert.equal(press({ key: '_', code: 'Minus', altKey: true, shiftKey: true }, undefined, 'win32'), false);
  assert.deepEqual(ran, ['split-terminal-right', 'split-terminal-down']);
  // a terminal with no split owner (a sign-in, a harness install log) leaves ⌘D to its program
  assert.equal(
    press({ key: 'd', code: 'KeyD', metaKey: true }, (id) => id === 'clear-terminal'),
    true,
  );
});

test('Find in terminal opens on ⌘F, and off macOS on Ctrl+Shift+F though Full view shares it, leaving Ctrl+F to the shell', () => {
  const ran: string[] = [];
  const press = (init: any, platform: string) =>
    terminalShortcut(new window.KeyboardEvent('keydown', { cancelable: true, ...init }) as any, {}, (id) => ran.push(id), platform);
  assert.equal(press({ key: 'f', code: 'KeyF', metaKey: true }, 'darwin'), false);
  for (const platform of ['linux', 'win32']) {
    assert.equal(press({ key: 'F', code: 'KeyF', ctrlKey: true, shiftKey: true }, platform), false);
    assert.equal(press({ key: 'f', code: 'KeyF', ctrlKey: true }, platform), true);
  }
  assert.deepEqual(ran, ['terminal-find', 'terminal-find', 'terminal-find']);
});
