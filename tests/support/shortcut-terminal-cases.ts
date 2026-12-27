// A terminal tab's split, close and focus keys against the real App fixture: from a split-capable terminal by key or menu,
// and a menu's key in a terminal no split tab holds falling back to the key's app action.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import { window as domWindow } from './dom.ts';
const window = domWindow as unknown as Window & typeof globalThis;

export function registerTerminalPaneCases(fx: any) {
  const { reset, mount, cmd, unmount, state } = fx;
  test('the bottom panel command shows the panel and hides it again', async () => {
    reset();
    await mount();
    for (const open of [true, false]) {
      await cmd('toggle-bottom-panel');
      assert.equal(state().bottomPanelOpen, open);
    }
    await unmount();
  });
  test('a terminal tab takes its split keys by key or by menu; a terminal without split panes leaves the menu key to the app', async () => {
    reset({ route: { name: 'thread', id: 'a' }, prefs: { fontSize: 14, codeFontSize: 12, keybindings: {} } });
    await mount();
    const wrap = document.createElement('div');
    wrap.innerHTML = '<div class="term-split"><div class="term-view"><input /></div></div><div class="term-view"><input /></div>';
    document.body.append(wrap);
    const [split, solo] = wrap.querySelectorAll('input');
    const press = (target: HTMLElement, init: KeyboardEventInit) =>
      act(async () => {
        target.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
      });
    const events: string[] = [];
    const receive = (e: Event) => events.push((e as CustomEvent).detail.id);
    window.addEventListener('workspace-shortcut', receive);
    split.focus();
    await press(split, { key: 'd', code: 'KeyD', metaKey: true });
    // ⇧⌘D arrives as the environment action's menu key
    await cmd('shortcut', { id: 'environment-action', combo: '⇧⌘D' });
    await press(split, { key: 'w', code: 'KeyW', metaKey: true, shiftKey: true });
    await press(split, { key: ']', code: 'BracketRight', metaKey: true, altKey: true });
    await press(split, { key: '[', code: 'BracketLeft', metaKey: true, altKey: true });
    // the pane moves have no default keys: run by id (a key the person gives them)
    for (const side of ['left', 'right', 'up', 'down']) await cmd('shortcut', `move-terminal-pane-${side}`);
    // a sign-in's terminal: the menu key is the key's app action (⌘D has none), not a split nobody takes
    solo.focus();
    await cmd('shortcut', { id: 'split-terminal-right', combo: '⌘D' });
    await press(solo, { key: 'd', code: 'KeyD', metaKey: true });
    window.removeEventListener('workspace-shortcut', receive);
    assert.deepEqual(events, [
      'split-terminal-right',
      'split-terminal-down',
      'close-terminal-pane',
      'next-terminal-pane',
      'prev-terminal-pane',
      'move-terminal-pane-left',
      'move-terminal-pane-right',
      'move-terminal-pane-up',
      'move-terminal-pane-down',
    ]);
    wrap.remove();
    await unmount();
  });
}
