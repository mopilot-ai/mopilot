// TermView over a process someone else owns (a harness install run in main): its transport carries data, input,
// size, exit and errors, and the view starts and kills no pty of its own.
import { FakeTerminal, terminalCalls as calls, terminalInstances as terms } from './support/terminal-ui-fake';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { fakeStore, markdownStub, settle, render } from './support/shell-panels-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import { stubStore } from './support/stubs.ts';

const store = fakeStore({ prefs: { codeFontSize: 12, keybindings: {} } });
(globalThis as any).ResizeObserver = class {
  observe() {}
  disconnect() {}
};
class FakeFit {
  fit() {}
}
const native = {
  pty: {
    onEvent: () => () => calls.push(['off']),
    spawn: async (id: string) => calls.push(['spawn', id]),
    write: () => undefined,
    resize: () => undefined,
    kill: async (id: string) => calls.push(['kill', id]),
  },
};
mock.module('@xterm/xterm', { namedExports: { Terminal: FakeTerminal } });
mock.module('@xterm/addon-fit', { namedExports: { FitAddon: FakeFit } });
mock.module('@xterm/xterm/css/xterm.css', { namedExports: {} });
stubStore(store.exports);
installNativeStub(native);
mock.module('../src/components/markdown/Markdown.tsx', { namedExports: markdownStub({ dark: true }) });
const { createElement, act } = await import('react');
const { TermView } = await import('../src/components/panels/TerminalPanel.tsx');

test("a term view on someone else's process uses its transport: no pty of its own, and closing leaves the process", async () => {
  const exits: number[] = [];
  const errors: string[] = [];
  const seen: any[] = [];
  let on: any = null;
  const transport = (tab: any, size: any, events: any) => {
    on = events;
    seen.push(['open', tab.id, size]);
    return {
      write: (d: string) => seen.push(['write', d]),
      resize: (c: number, r: number) => seen.push(['resize', c, r]),
      close: () => seen.push(['close']),
    };
  };
  const tab = { id: 'run-1', cwd: '', title: 'install' };
  const r = await render(
    createElement(TermView, {
      tab,
      visible: true,
      transport,
      onExit: (c: number) => exits.push(c),
      onError: (m: string) => errors.push(m),
    }),
  );
  await settle(act);
  const term = terms[0];
  await act(async () => {
    on.data('out');
    on.exit(0);
    on.error('gone');
  });
  assert.deepEqual(term.written, ['out', '\r\n\x1b[2m[process exited with code 0]\x1b[0m\r\n', '\r\n\x1b[31mgone\x1b[0m\r\n']);
  assert.deepEqual(exits, [0]);
  assert.deepEqual(errors, ['gone']);
  term.data!('y');
  term.resize!({ rows: 10, cols: 50 });
  await r.unmount();
  assert.deepEqual(seen, [['open', 'run-1', { cols: 80, rows: 24 }], ['write', 'y'], ['resize', 50, 10], ['close']]);
  assert.equal(calls.filter((c) => c[0] === 'spawn' || c[0] === 'kill').length, 0, 'no pty of its own');
});

test('a shared package log is read-only, and changing that view option never restarts its process', async () => {
  const seen: any[] = [];
  const transport = () => {
    seen.push(['open']);
    return {
      write: (d: string) => seen.push(['write', d]),
      resize() {},
      close() {
        seen.push(['close']);
      },
    };
  };
  const props = { tab: { id: 'package-output', cwd: '', title: 'install' }, visible: false, transport, onExit() {} };
  const r = await render(createElement(TermView, { ...props, readOnly: true }));
  const term = terms.at(-1)!;
  assert.equal(term.options.disableStdin, true);
  assert.equal(term.options.cursorBlink, false);
  // an ended terminal looks ended: its cursor is hidden, also when the window isn't focused
  assert.equal(term.options.cursorInactiveStyle, 'none');
  assert.deepEqual(term.written, ['\x1b[?25l']);
  assert.equal(r.host.querySelector('[role=log]')?.getAttribute('aria-label'), 'Command output');
  term.data!('discarded');
  assert.deepEqual(seen, [['open']]);
  await r.rerender(createElement(TermView, { ...props, readOnly: false }));
  assert.equal(term.options.disableStdin, false);
  assert.equal(term.options.cursorInactiveStyle, 'outline');
  // taking input again shows the cursor again
  assert.deepEqual(term.written, ['\x1b[?25l', '\x1b[?25h']);
  term.data!('accepted');
  assert.deepEqual(seen, [['open'], ['write', 'accepted']]);
  await r.unmount();
});

test('whether an ended command leaves its lines goes with its exit: a failure of some, any end of others, never a plain shell', async () => {
  const heard: [string, number, boolean][] = [];
  for (const keep of [undefined, 'failed', 'any'] as const) {
    let on: any = null;
    const transport = (_tab: any, _size: any, events: any) => ((on = events), { write() {}, resize() {}, close() {} });
    const tab = { id: `keep-${keep}`, cwd: '', title: 'x', keep };
    const onExit = (code: number, kept: boolean) => heard.push([String(keep), code, kept]);
    const r = await render(createElement(TermView, { tab, visible: false, transport, onExit }));
    await settle(act);
    await act(async () => (on.exit(0), on.exit(2)));
    await r.unmount();
  }
  assert.deepEqual(heard, [
    ['undefined', 0, false],
    ['undefined', 2, false],
    ['failed', 0, false],
    ['failed', 2, true],
    ['any', 0, true],
    ['any', 2, true],
  ]);
});

test('a terminal that comes on screen unasked leaves the keyboard where it is; one the person shows or steps to takes it', async () => {
  const first = terms.length;
  const transport = () => ({ write() {}, resize() {}, close() {} });
  let asked = true;
  /** the panes on screen, the focused one first; the others are mounted and hidden */
  const view = (front: string[]) =>
    createElement(
      'div',
      null,
      ['mine', 'other', 'beside'].map((id) =>
        createElement(TermView, {
          key: id,
          tab: { id, cwd: '', title: id },
          visible: front.includes(id),
          focused: front[0] === id,
          asked: () => asked,
          transport,
          onExit() {},
        }),
      ),
    );
  /** What happens to the panes, by the person or not; then the pane changes again before the next frame. */
  const change = async (unasked: boolean, front: string[]) => {
    asked = !unasked;
    await r.rerender(view(front));
    asked = unasked;
    // the views' own frame was asked for before this one
    await act(async () => void (await new Promise((done) => requestAnimationFrame(done))));
    return terms.slice(first).map((t) => t.focused);
  };
  const r = await render(view([]));
  assert.deepEqual(await change(false, ['mine']), [1, 0, 0]);
  assert.deepEqual(await change(true, ['other', 'beside']), [1, 0, 0], 'an agent opens one, or closes what stood before it');
  assert.deepEqual(await change(false, ['beside', 'other']), [1, 0, 1], 'the person steps to the pane beside it');
  assert.deepEqual(await change(true, ['mine']), [1, 0, 1]);
  assert.deepEqual(await change(false, ['other', 'beside']), [1, 1, 1], 'the person picks the tab');
  await r.unmount();
});
