// The terminal view's find bar: ⌘F in a focused terminal, the field, match case, the find keys, Clear, and Escape.
import { FakeTerminal, terminalInstances as terms } from './support/terminal-ui-fake';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { fakeStore, markdownStub, settle, render, typeInto } from './support/shell-panels-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import { stubStore } from './support/stubs.ts';

const store = fakeStore({ prefs: { codeFontSize: 12, keybindings: {} } });
(globalThis as any).ResizeObserver = class {
  observe() {}
  disconnect() {}
};
const selected: unknown[] = [];
/** The panel's fake with a buffer the search can read: one cell a character. */
class FindTerminal extends FakeTerminal {
  constructor(options: any) {
    super(options);
    const lines = () => this.lines;
    this.buffer.active = {
      get length() {
        return lines().length;
      },
      baseY: 0,
      cursorY: 0,
      viewportY: 0,
      getLine: (y: number) => ({
        isWrapped: false,
        length: lines()[y].length,
        getCell: (x: number) => ({ getChars: () => lines()[y][x], getWidth: () => 1 }),
        translateToString: () => lines()[y],
      }),
    } as any;
  }
  registerMarker() {
    return undefined;
  }
  select(...at: unknown[]) {
    selected.push(at);
  }
  clearSelection() {
    selected.push(null);
  }
  hasSelection() {
    return false;
  }
  scrollToLine() {}
  onWriteParsed() {
    return { dispose() {} };
  }
}
mock.module('@xterm/xterm', { namedExports: { Terminal: FindTerminal } });
mock.module('@xterm/addon-fit', {
  namedExports: {
    FitAddon: class {
      fit() {}
    },
  },
});
mock.module('@xterm/xterm/css/xterm.css', { namedExports: {} });
stubStore(store.exports);
installNativeStub({
  pty: { onEvent: () => () => {}, spawn: async () => {}, write() {}, resize() {}, kill: async () => {} },
});
mock.module('../src/components/markdown/Markdown.tsx', { namedExports: markdownStub({ dark: true }) });
const { createElement, act } = await import('react');
const { MATCH_CAP } = await import('../src/lib/terminalSearch.ts');
const { TermView } = await import('../src/components/panels/TerminalPanel.tsx');

const key = (init: any) => new KeyboardEvent('keydown', { cancelable: true, bubbles: true, ...init });

test('⌘F opens the bar over a focused terminal; type, step, match case and close', async () => {
  const r = await render(createElement(TermView, { tab: { id: 't', cwd: '/r', title: 'r' }, visible: true, onExit() {} }));
  await settle(act);
  const term = terms[0];
  term.lines = ['Mark mark', 'mark'];
  const bar = () => r.host.querySelector('.term-find');
  const field = () => r.host.querySelector('input') as HTMLInputElement;
  const count = () => r.host.querySelector('.chat-find-count')!.textContent;
  const button = (name: string) => r.host.querySelector(`[aria-label="${name}"]`) as HTMLButtonElement;
  const press = async (init: any) => {
    const event = key(init);
    let pass: boolean | undefined;
    await act(async () => void (pass = term.keyHandler!(event)));
    return pass;
  };
  // closed, the find keys are the program's
  assert.equal(await press({ key: 'g', code: 'KeyG', metaKey: true }), true);
  assert.equal(bar(), null);
  assert.equal(await press({ key: 'f', code: 'KeyF', metaKey: true }), false);
  assert.equal(document.activeElement, field());
  assert.equal(field().getAttribute('aria-label'), 'Find in terminal');
  await act(async () => typeInto(field(), 'mark'));
  assert.equal(count(), '1 of 3');
  assert.deepEqual(selected.at(-1), [0, 0, 4]);
  await act(async () => field().dispatchEvent(key({ key: 'Enter' })));
  assert.equal(count(), '2 of 3');
  await act(async () => field().dispatchEvent(key({ key: 'Enter', shiftKey: true })));
  assert.equal(count(), '1 of 3');
  // the find-next key from the terminal itself, and from the field
  assert.equal(await press({ key: 'g', code: 'KeyG', metaKey: true }), false);
  assert.equal(count(), '2 of 3');
  await act(async () => field().dispatchEvent(key({ key: 'g', code: 'KeyG', metaKey: true, shiftKey: true })));
  assert.equal(count(), '1 of 3');
  // ⌘F again takes the field back
  field().blur();
  await press({ key: 'f', code: 'KeyF', metaKey: true });
  assert.equal(document.activeElement, field());
  await act(async () => button('Match case').click());
  assert.equal(button('Match case').getAttribute('aria-pressed'), 'true');
  assert.equal(count(), '1 of 2');
  // after Clear a match still there is the current one (this fake keeps its lines)
  await press({ key: 'l', code: 'KeyL', ctrlKey: true });
  assert.equal(count(), '1 of 2');
  const focused = term.focused;
  await act(async () => button('Match case').dispatchEvent(key({ key: 'Escape' })));
  assert.equal(bar(), null);
  assert.equal(term.focused, focused + 1);
  // the same term the next time, and Escape in the field closes too
  await press({ key: 'f', code: 'KeyF', metaKey: true });
  assert.equal(field().value, 'mark');
  await act(async () => field().dispatchEvent(key({ key: 'Escape' })));
  assert.equal(bar(), null);
  // a menu's workspace shortcut for the terminal holding focus opens it too
  const view = r.host.querySelector('.term-view') as HTMLElement;
  view.tabIndex = 0;
  await act(async () => view.focus());
  await act(async () => window.dispatchEvent(new CustomEvent('workspace-shortcut', { detail: { id: 'terminal-find' } })));
  assert.ok(bar());
  await act(async () => button('Close find bar').click());
  assert.equal(bar(), null);
  // past the cap the count says there are more
  term.lines = Array.from({ length: MATCH_CAP + 1 }, () => 'mark');
  await press({ key: 'f', code: 'KeyF', metaKey: true });
  assert.equal(count(), `1 of ${MATCH_CAP}+`);
  await r.unmount();
  // a gone view takes no keys for itself
  assert.equal(term.keyHandler!(key({ key: 'f', code: 'KeyF', metaKey: true })), true);
});

test('after a click the bar still takes Escape and the find keys; hidden with its tab it takes no keyboard', async () => {
  const view = (visible: boolean) => createElement(TermView, { tab: { id: 'h', cwd: '/r', title: 'r' }, visible, onExit() {} });
  const r = await render(view(true));
  await settle(act);
  const term = terms.at(-1)!;
  term.lines = ['mark mark'];
  const field = () => r.host.querySelector('input') as HTMLInputElement;
  const button = (name: string) => r.host.querySelector(`[aria-label="${name}"]`) as HTMLButtonElement;
  const open = () => act(async () => void term.keyHandler!(key({ key: 'f', code: 'KeyF', metaKey: true })));
  await open();
  await act(async () => typeInto(field(), 'mark'));

  // another tab and back: the keyboard stays where it was
  const other = document.body.appendChild(document.createElement('input'));
  other.focus();
  await r.rerender(view(false));
  assert.equal((r.host.querySelector('.term-find') as HTMLElement).hidden, true);
  await r.rerender(view(true));
  assert.equal((r.host.querySelector('.term-find') as HTMLElement).hidden, false);
  assert.equal(document.activeElement, other);
  other.remove();

  // the terminal's own key, where it is not the browser pane's (⌃⇧F off macOS), works on the field and on a button
  // in place: the bar holds the object it rendered with
  const bindings = store.exports.useStore.getState().prefs.keybindings;
  bindings['terminal-find'] = '⇧⌘Y';
  for (const from of [field, () => button('Next match')]) {
    field().blur();
    const event = key({ key: 'y', code: 'KeyY', metaKey: true, shiftKey: true });
    await act(async () => void from().dispatchEvent(event));
    assert.equal(event.defaultPrevented, true);
    assert.equal(document.activeElement, field());
  }
  delete bindings['terminal-find'];

  for (const name of ['Previous match', 'Next match']) {
    await open();
    await act(async () => button(name).click());
    const focused = term.focused;
    const event = key({ key: 'Escape' });
    await act(async () => void button(name).dispatchEvent(event));
    assert.equal(event.defaultPrevented, true);
    assert.equal(r.host.querySelector('.term-find'), null);
    assert.equal(term.focused, focused + 1);
  }
  await r.unmount();
});
