// Terminal split panes with fake xterm and PTY boundaries: each pane its own shell under a stable id; split, close,
// focus and resize by key, menu and pointer (the bottom panel's restore is terminalRestoreUI.test.ts).
import { FakeTerminal, terminalCalls as calls, terminalInstances as terms } from './support/terminal-ui-fake';
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { fakeStore, markdownStub, settle, render } from './support/shell-panels-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import { stubStore } from './support/stubs.ts';

const store = fakeStore({ prefs: { codeFontSize: 12, keybindings: {} } });
class FakeFit {
  fit() {}
}
(globalThis as any).ResizeObserver = class {
  observe() {}
  disconnect() {}
};

const ptyListeners = new Set<(e: any) => void>();
const ptyListener = (e: any) => ptyListeners.forEach((cb) => cb(e));
const saved = { take: null as any, takeError: null as unknown, saveError: null as unknown, records: [] as any[] };
const native = {
  pty: {
    onEvent: (cb: (e: any) => void) => {
      ptyListeners.add(cb);
      return () => ptyListeners.delete(cb);
    },
    spawn: async (id: string, opts: any) => {
      calls.push(['spawn', id, opts]);
    },
    write: (id: string, d: string) => calls.push(['write', id, d]),
    resize: () => {},
    kill: async (id: string) => {
      calls.push(['kill', id]);
    },
  },
  terminals: {
    take: async (surface: string) => {
      calls.push(['take', surface]);
      if (saved.takeError) throw saved.takeError;
      return saved.take;
    },
    save: (surface: string, record: any) => {
      if (saved.saveError) throw saved.saveError;
      saved.records.push([surface, record]);
    },
  },
};
/** the edge drag's options, driven by hand (its own frames and pointer capture are src/lib/edgeDrag.ts's tests) */
const drags: any[] = [];
mock.module('../src/lib/edgeDrag.ts', {
  namedExports: {
    startEdgeDrag: (_press: unknown, opts: any) => {
      drags.push(opts);
      return () => calls.push(['stop drag']);
    },
  },
});
mock.module('@xterm/xterm', { namedExports: { Terminal: FakeTerminal } });
mock.module('@xterm/addon-fit', { namedExports: { FitAddon: FakeFit } });
mock.module('@xterm/xterm/css/xterm.css', { namedExports: {} });
stubStore(store.exports);
installNativeStub(native);
mock.module('../src/components/markdown/Markdown.tsx', { namedExports: markdownStub({ dark: true }) });
const { createElement, act, useState } = await import('react');
const { TermView } = await import('../src/components/panels/TerminalPanel.tsx');
const { isLiveTerminal } = await import('../src/lib/terminalClose.ts');
const { TerminalSplit, applyPaneAction, paneTab, restoredText, terminalLines, placeAll } = await import(
  '../src/components/panels/TerminalSplit.tsx'
);

beforeEach(() => {
  calls.length = 0;
  terms.length = 0;
  drags.length = 0;
  saved.take = null;
  saved.takeError = null;
  saved.saveError = null;
  saved.records.length = 0;
});

const key = (init: any) => new KeyboardEvent('keydown', { cancelable: true, ...init });
const spawned = () => calls.filter((c) => c[0] === 'spawn').map((c) => c[1] as string);

/** A split tab whose layout lives in a parent, as the panel and the side pane hold it. */
function harness(tab: any, extra: any = {}) {
  const seen = { exits: [] as number[], closes: 0, layouts: [] as any[], terms: [] as [string, unknown][] };
  function Holder() {
    const [state, setState] = useState<{ layout?: any; focused?: string }>({});
    return createElement(TerminalSplit, {
      tab,
      layout: state.layout,
      focused: state.focused,
      visible: true,
      onLayout: (layout: any, focused: string) => {
        seen.layouts.push({ layout, focused });
        setState({ layout, focused });
      },
      onExit: (code: number) => seen.exits.push(code),
      onClose: () => seen.closes++,
      onTerminal: (pane: string, term: unknown) => seen.terms.push([pane, term]),
      ...extra,
    });
  }
  return { seen, el: createElement(Holder) };
}
const last = (seen: any) => seen.layouts.at(-1);
/** A native menu key (⇧⌘D is one): main sends it to the window, which hands it to the terminal holding focus. */
async function menuKey(host: HTMLElement, pane: string, id: string) {
  const view = host.querySelector(`[data-pane="${pane}"] .term-view`) as HTMLElement;
  view.tabIndex = 0;
  await act(async () => view.focus());
  await act(async () => window.dispatchEvent(new CustomEvent('workspace-shortcut', { detail: { id } })));
  view.blur();
}
const focusedPane = (host: HTMLElement) => host.querySelector('[data-focused="true"]')?.getAttribute('data-pane');

test('⌘D splits right, ⇧⌘D splits down: each new pane is its own shell in the tab’s folder, and takes focus', async () => {
  const { seen, el } = harness({ id: 't', cwd: '/repo', title: 'repo', command: ['bash'], input: 'echo\r' });
  const r = await render(el);
  await settle(act);
  assert.deepEqual(spawned(), ['t']);
  assert.deepEqual(
    seen.terms.map(([p, term]) => [p, !!term]),
    [['t', true]],
  );
  await act(async () => assert.equal(terms[0].keyHandler!(key({ key: 'd', code: 'KeyD', metaKey: true })), false));
  await settle(act);
  const right = last(seen).layout.b.pane;
  assert.match(right, /^term-/);
  assert.equal(last(seen).focused, right);
  // the new pane is a login shell: the tab's command and startup input are its first pane's alone
  const opts = calls.find((c) => c[0] === 'spawn' && c[1] === right)![2] as any;
  assert.equal(opts.cwd, '/repo');
  assert.equal(opts.command, undefined);
  assert.equal(focusedPane(r.host), right);
  assert.ok(terms[1].focused > 0, 'the new pane has focus');
  // ⇧⌘D is a native menu key: it arrives as a workspace shortcut for the terminal holding focus
  const view = r.host.querySelector(`[data-pane="${right}"] .term-view`) as HTMLElement;
  view.tabIndex = 0;
  await act(async () => view.focus());
  await act(async () => window.dispatchEvent(new CustomEvent('workspace-shortcut', { detail: { id: 'split-terminal-down' } })));
  await settle(act);
  const down = last(seen).layout.b.b.pane;
  assert.equal(last(seen).layout.b.dir, 'column');
  assert.deepEqual(spawned(), ['t', right, down]);
  assert.equal(calls.filter((c) => c[0] === 'kill').length, 0, 'no shell restarted when its pane moved in the tree');
  // other workspace shortcuts, and any while focus is elsewhere, are not the tab's
  const before = seen.layouts.length;
  window.dispatchEvent(new CustomEvent('workspace-shortcut', { detail: { id: 'browser-back' } }));
  view.blur();
  window.dispatchEvent(new CustomEvent('workspace-shortcut', { detail: { id: 'split-terminal-down' } }));
  assert.equal(seen.layouts.length, before);
  // Clear still clears its own pane
  assert.equal(terms[0].keyHandler!(key({ key: 'l', code: 'KeyL', ctrlKey: true })), false);
  assert.ok(calls.some((c) => c[0] === 'clear'));
  await r.unmount();
  assert.equal(seen.terms.filter(([, term]) => term === null).length, 3, 'each pane lets its terminal go');
});

test('focus moves with ⌥⌘] / ⌥⌘[, a click or keyboard focus; closing a pane ends only its shell, and the last closes the tab', async () => {
  const { seen, el } = harness({ id: 't', cwd: '/r', title: 'r' });
  const r = await render(el);
  await settle(act);
  await act(async () => terms[0].keyHandler!(key({ key: 'd', code: 'KeyD', metaKey: true })));
  await act(async () => terms[1].keyHandler!(key({ key: 'd', code: 'KeyD', metaKey: true })));
  await settle(act);
  const [, a, b] = spawned();
  assert.equal(focusedPane(r.host), b);
  await act(async () => terms[2].keyHandler!(key({ key: ']', code: 'BracketRight', metaKey: true, altKey: true })));
  assert.equal(focusedPane(r.host), 't', 'wraps to the first');
  await act(async () => terms[0].keyHandler!(key({ key: '[', code: 'BracketLeft', metaKey: true, altKey: true })));
  assert.equal(focusedPane(r.host), b);
  // a held key repeats the focus step
  await act(async () => terms[2].keyHandler!(key({ key: '[', code: 'BracketLeft', metaKey: true, altKey: true, repeat: true })));
  assert.equal(focusedPane(r.host), a);
  const pane = (id: string) => r.host.querySelector(`[data-pane="${id}"]`) as HTMLElement;
  await act(async () => pane('t').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
  assert.equal(focusedPane(r.host), 't');
  const count = seen.layouts.length;
  await act(async () => pane('t').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
  assert.equal(seen.layouts.length, count, 'a click on the focused pane changes nothing');
  await act(async () => pane(b).dispatchEvent(new FocusEvent('focus')));
  await act(async () => pane(b).dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
  assert.equal(focusedPane(r.host), b);
  // ⇧⌘W closes the focused pane: focus goes to the pane before it
  await act(async () => terms[2].keyHandler!(key({ key: 'w', code: 'KeyW', metaKey: true, shiftKey: true })));
  await settle(act);
  assert.deepEqual(
    calls.filter((c) => c[0] === 'kill').map((c) => c[1]),
    [b],
  );
  assert.equal(focusedPane(r.host), a);
  await act(async () => terms[1].keyHandler!(key({ key: 'w', code: 'KeyW', metaKey: true, shiftKey: true })));
  await settle(act);
  assert.equal(focusedPane(r.host), undefined, 'one pane left: no focus mark');
  assert.equal(seen.closes, 0);
  await act(async () => terms[0].keyHandler!(key({ key: 'w', code: 'KeyW', metaKey: true, shiftKey: true })));
  assert.equal(seen.closes, 1, 'the last pane closes the tab');
  await r.unmount();
});

test('⇧⌘W with the focus on no pane of the split closes its first pane', async () => {
  const layout = { dir: 'row', a: { pane: 't' }, b: { pane: 'p1' }, ratio: 0.5 };
  const { seen, el } = harness({ id: 't', cwd: '/work', title: 'work' }, { layout, focused: 'gone' });
  const r = await render(el);
  await settle(act);
  await act(async () => terms[0].keyHandler!(key({ key: 'w', code: 'KeyW', metaKey: true, shiftKey: true })));
  await settle(act);
  assert.deepEqual(last(seen).layout, { pane: 'p1' });
  await r.unmount();
});

test('a shell that ends while the person is elsewhere hands the keyboard to no other pane; one they are in does', async () => {
  let asked = true;
  const unasked = (change: () => void) => {
    asked = false;
    change();
  };
  const { el } = harness({ id: 't', cwd: '/r', title: 'r' }, { unasked, asked: () => asked });
  const r = await render(el);
  await settle(act);
  for (const from of [0, 1]) {
    await act(async () => terms[from].keyHandler!(key({ key: 'd', code: 'KeyD', metaKey: true })));
    await settle(act);
  }
  const [, a, b] = spawned();
  const before = terms[0].focused;
  const message = document.body.appendChild(document.createElement('textarea'));
  message.focus();
  // the pane in focus ends: the first has the tab's focus now
  await act(async () => ptyListener({ id: b, type: 'exit', exitCode: 0 }));
  await settle(act);
  assert.deepEqual([asked, terms[0].focused], [false, before]);

  asked = true;
  const view = r.host.querySelector(`[data-pane="${a}"] .term-view`) as HTMLElement;
  view.tabIndex = 0;
  await act(async () => view.focus());
  await act(async () => ptyListener({ id: a, type: 'exit', exitCode: 0 }));
  await settle(act);
  assert.deepEqual([asked, terms[0].focused], [true, before + 1]);
  message.remove();
  await r.unmount();
});

test('a pane whose shell exits leaves the split; the last one’s exit is the tab’s, as before', async () => {
  const { seen, el } = harness({ id: 't', cwd: '/r', title: 'r' });
  const r = await render(el);
  await settle(act);
  await act(async () => terms[0].keyHandler!(key({ key: 'd', code: 'KeyD', metaKey: true })));
  await act(async () => terms[1].keyHandler!(key({ key: 'd', code: 'KeyD', metaKey: true })));
  await settle(act);
  const [, a, b] = spawned();
  // an exit in a pane without focus keeps the focus
  await act(async () => ptyListener({ id: a, type: 'exit', exitCode: 0 }));
  assert.deepEqual(last(seen), { layout: { dir: 'row', a: { pane: 't' }, b: { pane: b }, ratio: 0.5 }, focused: b });
  // the focused pane exits: focus goes to the first
  await act(async () => ptyListener({ id: b, type: 'exit', exitCode: 1 }));
  assert.deepEqual(last(seen), { layout: { pane: 't' }, focused: 't' });
  await act(async () => ptyListener({ id: 't', type: 'exit', exitCode: 3 }));
  assert.deepEqual(seen.exits, [3]);
  await r.unmount();
});

test('a command that leaves its lines keeps its pane beside others; a shell added to its tab closes as any shell does', async () => {
  const { seen, el } = harness({ id: 'cmd', cwd: '/r', title: 'r', command: ['npm', 'test'], keep: 'any' });
  const r = await render(el);
  await settle(act);
  await act(async () => terms[0].keyHandler!(key({ key: 'd', code: 'KeyD', metaKey: true })));
  await settle(act);
  const shell = spawned()[1];
  const tab = () => ({ kind: 'terminal', id: 'cmd', termLayout: last(seen).layout });
  const layouts = seen.layouts.length;
  await act(async () => ptyListener({ id: 'cmd', type: 'exit', exitCode: 0 }));
  assert.equal(seen.layouts.length, layouts, 'its output is still beside the shell');
  assert.equal(isLiveTerminal(tab()), true, 'the shell is there to type in');
  await act(async () => ptyListener({ id: shell, type: 'exit', exitCode: 1 }));
  assert.deepEqual(last(seen).layout, { pane: 'cmd' });
  assert.deepEqual([seen.exits, isLiveTerminal(tab())], [[], false]);
  await r.unmount();
  // the command's pane closed by hand first: the shell's exit is the tab's, whatever it answered
  const other = harness({ id: 'cmd2', cwd: '/r', title: 'r', command: ['npm', 'test'], keep: 'failed' });
  const again = await render(other.el);
  await settle(act);
  await act(async () => terms.at(-1)!.keyHandler!(key({ key: 'd', code: 'KeyD', metaKey: true })));
  await settle(act);
  const left = spawned().at(-1)!;
  await menuKey(again.host, 'cmd2', 'close-terminal-pane');
  await settle(act);
  assert.deepEqual(last(other.seen).layout, { pane: left });
  await act(async () => ptyListener({ id: left, type: 'exit', exitCode: 130 }));
  assert.deepEqual(other.seen.exits, [130]);
  await again.unmount();
});

test('a divider drag places the panes each frame and commits the ratio on release', async () => {
  const { seen, el } = harness({ id: 't', cwd: '/r', title: 'r' });
  const r = await render(el);
  await settle(act);
  await act(async () => terms[0].keyHandler!(key({ key: 'd', code: 'KeyD', metaKey: true })));
  await settle(act);
  await menuKey(r.host, spawned()[1], 'split-terminal-down');
  await settle(act);
  const box = r.host.querySelector('.term-split') as HTMLElement;
  box.getBoundingClientRect = () => ({ left: 100, top: 50, width: 400, height: 200 }) as DOMRect;
  const [row, column] = [...r.host.querySelectorAll<HTMLElement>('.term-divider')];
  assert.equal(row.getAttribute('aria-orientation'), 'vertical');
  assert.equal(column.getAttribute('aria-orientation'), 'horizontal');
  // a right click starts nothing
  await act(async () => row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 2 })));
  assert.equal(drags.length, 0);
  await act(async () => row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
  const d = drags[0];
  assert.equal(d.axis, 'column');
  assert.equal(d.size({ clientX: 100 + 120, clientY: 0 }), 0.3);
  assert.equal(d.size({ clientX: 0, clientY: 0 }), 0.1, 'clamped');
  const count = seen.layouts.length;
  d.apply(0.3);
  assert.equal(seen.layouts.length, count, 'a frame changes no state');
  assert.equal((r.host.querySelector('[data-pane="t"]') as HTMLElement).style.width, '30%');
  assert.equal(row.style.left, '30%');
  await act(async () => d.commit(0.3));
  assert.equal(last(seen).layout.ratio, 0.3);
  d.ended();
  // the second divider resizes the stacked split, measured within its own box
  await act(async () => column.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
  assert.equal(drags[1].axis, 'row');
  assert.equal(drags[1].size({ clientX: 0, clientY: 50 + 150 }), 0.75);
  // a split with no size yet measures nothing past its edge
  box.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0 }) as DOMRect;
  await act(async () => row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
  await act(async () => column.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
  assert.equal(drags.at(-2).size({ clientX: 5, clientY: 5 }), 0.9);
  assert.equal(drags.at(-1).size({ clientX: 5, clientY: 5 }), 0.9);
  calls.length = 0;
  // a new press drops the drag before it; unmounting drops the last
  await act(async () => column.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
  assert.equal(calls.filter((c) => c[0] === 'stop drag').length, 1);
  await r.unmount();
  assert.equal(calls.filter((c) => c[0] === 'stop drag').length, 2);
});

test('placing panes ignores elements that are not in the layout', () => {
  const el = document.createElement('div');
  el.innerHTML = '<div data-pane="x"></div><div data-pane="gone"></div>';
  placeAll(el, { dir: 'row', a: { pane: 'x' }, b: { pane: 'y' }, ratio: 0.25 });
  assert.equal((el.firstChild as HTMLElement).style.width, '25%');
  assert.equal((el.lastChild as HTMLElement).style.width, '');
});

test('a restored pane shows its old lines, dimmed, above the marker, before its new shell starts', async () => {
  const text = restoredText('$ make\ndone', '/r');
  const { el } = harness({ id: 't', cwd: '/r', title: 'r' }, { restored: { t: text } });
  const r = await render(el);
  await settle(act);
  assert.equal(terms[0].written[0], text);
  assert.equal(
    text,
    '\x1b[2m$ make\r\ndone\x1b[0m\r\n\x1b[2m── restored after restart: a new shell in /r; nothing was run again ──\x1b[0m\r\n',
  );
  assert.equal(
    restoredText('', '/home', '/gone'),
    '\x1b[2m── restored after restart: /gone no longer exists, so this new shell started in /home ──\x1b[0m\r\n',
  );
  await r.unmount();
});

test('a terminal with no split owner keeps split keys for its shell', async () => {
  const r = await render(createElement(TermView, { tab: { id: 'solo', cwd: '/', title: 'x' }, visible: true, onExit() {} }));
  assert.equal(terms[0].keyHandler!(key({ key: 'd', code: 'KeyD', metaKey: true })), true);
  await r.unmount();
  // a view with an owner that names no limit takes every terminal action
  const ran: string[] = [];
  const owned = await render(
    createElement(TermView, {
      tab: { id: 'owned', cwd: '/', title: 'x' },
      visible: true,
      onExit() {},
      onShortcut: (id: string) => ran.push(id),
    }),
  );
  assert.equal(terms[1].keyHandler!(key({ key: ']', code: 'BracketRight', metaKey: true, altKey: true })), false);
  assert.deepEqual(ran, ['next-terminal-pane']);
  await owned.unmount();
});

test('pane actions, pane tabs and kept lines', () => {
  let n = 0;
  const make = () => `p${++n}`;
  const one = { pane: 't' };
  const two: any = applyPaneAction(one, 'missing', 'split-terminal-down', make) as any;
  assert.deepEqual({ ...two }, { layout: { dir: 'column', a: { pane: 't' }, b: { pane: 'p1' }, ratio: 0.5 }, focused: 'p1' });
  // closing the first pane: no pane before it, focus goes to the first left
  assert.deepEqual(applyPaneAction(two.layout, 't', 'close-terminal-pane'), { layout: { pane: 'p1' }, focused: 'p1' });
  assert.equal(applyPaneAction(one, 't', 'close-terminal-pane'), 'close');
  assert.deepEqual(applyPaneAction(two.layout, 'p1', 'next-terminal-pane'), { layout: two.layout, focused: 't' });
  const machine = { id: 'm', cwd: '/home', title: 'box', where: 'ssh:box\n/w', command: ['/usr/bin/ssh', 'box'] };
  assert.equal(paneTab(machine, 'm'), machine);
  assert.deepEqual(paneTab(machine, 'x'), { id: 'x', cwd: '/home', title: 'box', where: 'ssh:box\n/w', command: ['/usr/bin/ssh', 'box'] });
  const lines = (rows: (string | undefined)[]) =>
    ({
      buffer: {
        normal: { length: rows.length, getLine: (i: number) => (rows[i] === undefined ? undefined : { translateToString: () => rows[i] }) },
      },
    }) as any;
  assert.equal(terminalLines(lines(['a', undefined, 'b', '  ', ''])), 'a\n\nb');
  assert.equal(terminalLines(lines(['1', '2', '3']), 2), '2\n3');
});

test('focus keys in a tab of one pane stay the shell’s (Alt+arrows off macOS, AltGr’s ~ [ ])', async () => {
  const { el } = harness({ id: 't', cwd: '/r', title: 'r' });
  const r = await render(el);
  await settle(act);
  assert.equal(terms[0].keyHandler!(key({ key: ']', code: 'BracketRight', metaKey: true, altKey: true })), true);
  await act(async () => terms[0].keyHandler!(key({ key: 'd', code: 'KeyD', metaKey: true })));
  await settle(act);
  assert.equal(terms[0].keyHandler!(key({ key: ']', code: 'BracketRight', metaKey: true, altKey: true })), false);
  await r.unmount();
});
