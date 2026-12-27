// The bottom terminal panel's restore with fake xterm and PTY boundaries: tabs, split panes and lines kept and brought
// back under a restored marker, never running a command again, and the bridge failing or the panel leaving mid-read.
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
const { createElement, act } = await import('react');
const { TerminalPanel } = await import('../src/components/panels/TerminalPanel.tsx');
const { restoredText } = await import('../src/components/panels/TerminalSplit.tsx');
const restore = await import('../src/components/panels/terminalRestore.ts');
const { hideTerminalPanel } = await import('../src/lib/terminalClose.ts');

beforeEach(() => {
  calls.length = 0;
  terms.length = 0;
  drags.length = 0;
  saved.take = null;
  saved.takeError = null;
  saved.saveError = null;
  saved.records.length = 0;
});

test('a panel hidden while its kept tabs are read goes at once: it has no shell to ask about', async () => {
  let read = (_record: null) => {};
  saved.take = new Promise((resolve) => (read = resolve));
  const r = await render(createElement(TerminalPanel, { cwd: '/repo' }));
  const hide = mock.fn();
  await hideTerminalPanel(hide);
  assert.equal(hide.mock.callCount(), 1);
  await act(async () => read(null));
  await r.unmount();
});

const key = (init: any) => new KeyboardEvent('keydown', { cancelable: true, ...init });
const spawned = () => calls.filter((c) => c[0] === 'spawn').map((c) => c[1] as string);

test('what is kept: plain shells with their layout and lines, never a machine’s ssh; and back again', () => {
  const tabs = [
    { id: 'a', cwd: '/a', title: 'a' },
    {
      id: 'b',
      cwd: '/b',
      title: 'b',
      layout: { dir: 'row' as const, a: { pane: 'b' }, b: { pane: 'c' }, ratio: 0.4 },
      focused: 'c',
      kept: { c: 'old c' },
    },
    { id: 'm', cwd: '/', title: 'box', where: 'x', command: ['ssh'] },
    { id: 's', cwd: '/', title: 'sign in', command: ['claude', 'auth', 'login'] },
  ];
  const record = restore.savedTerminals(tabs, 'm', (pane) => (pane === 'a' ? 'lines of a' : pane === 'b' ? '' : undefined));
  assert.deepEqual(record, {
    active: 'a',
    tabs: [
      { id: 'a', cwd: '/a', title: 'a', layout: { pane: 'a' }, focused: 'a', scrollback: { a: 'lines of a' } },
      { id: 'b', cwd: '/b', title: 'b', layout: tabs[1].layout, focused: 'c', scrollback: { c: 'old c' } },
    ],
  });
  assert.equal(restore.savedTerminals(tabs, 'b', () => undefined).active, 'b');
  assert.deepEqual(
    restore.savedTerminals([], null, () => undefined),
    { active: null, tabs: [] },
  );
  const back = restore.restoredTabs({
    active: 'gone',
    tabs: [
      { ...record.tabs[1], missing: '/old' },
      {
        id: 'z',
        cwd: '/z',
        title: 'z',
        layout: { dir: 'row', a: { pane: 'z' }, b: { pane: 'z' }, ratio: 1 } as any,
        focused: 'z',
        scrollback: undefined as any,
      },
    ],
  });
  assert.equal(back.active, 'b');
  assert.equal(back.tabs[0].restored!.c, restoredText('old c', '/b', '/old'));
  assert.equal(back.tabs[0].restored!.b, restoredText('', '/b', '/old'));
  assert.deepEqual(back.tabs[1].layout, { pane: 'z' }, 'a bad layout is one pane');
  assert.deepEqual(back.tabs[1].kept, {});
  assert.deepEqual(restore.restoredTabs(null), { tabs: [], active: null });
  assert.equal(restore.restoredTabs({ active: 'b', tabs: record.tabs }).active, 'b');
  // a pane's lines stay readable once its terminal has gone, until the pane itself is
  const panes = restore.paneLines();
  const term = { buffer: { normal: { length: 1, getLine: () => ({ translateToString: () => 'kept' }) } } } as any;
  panes.set('p', term);
  assert.equal(panes.lines('p'), 'kept');
  panes.set('p', null);
  panes.set('never', null);
  assert.equal(panes.lines('p'), 'kept');
  assert.equal(panes.lines('never'), undefined);
});

test('the bottom panel brings back its tabs, split panes and lines; a gone folder says so; nothing is run again', async () => {
  saved.take = {
    active: 'two',
    tabs: [
      { id: 'one', cwd: '/w/one', title: 'one', layout: { pane: 'one' }, focused: 'one', scrollback: { one: '$ npm test\nok' } },
      {
        id: 'two',
        cwd: '/home/me',
        missing: '/w/deleted',
        title: 'two',
        layout: { dir: 'row', a: { pane: 'two' }, b: { pane: 'side' }, ratio: 0.3 },
        focused: 'side',
        scrollback: { side: 'right' },
      },
    ],
  };
  const r = await render(createElement(TerminalPanel, { cwd: '/w/app' }));
  await settle(act);
  assert.deepEqual(calls[0], ['take', 'bottom']);
  assert.deepEqual(
    [...r.host.querySelectorAll('.bottom-tab')].map((t) => [t.textContent, t.classList.contains('active')]),
    [
      ['one', false],
      ['two', true],
    ],
  );
  assert.deepEqual(spawned().sort(), ['one', 'side', 'two']);
  for (const c of calls.filter((x) => x[0] === 'spawn')) assert.equal((c[2] as any).command, undefined, 'a login shell, not a command');
  assert.equal(calls.filter((c) => c[0] === 'write').length, 0, 'nothing is typed into a restored shell');
  const written = (id: string) => terms[spawned().indexOf(id)].written[0];
  assert.match(written('one'), /\$ npm test\r\nok.*restored after restart: a new shell in \/w\/one; nothing was run again/s);
  assert.match(written('side'), /right.*\/w\/deleted no longer exists, so this new shell started in \/home\/me/s);
  assert.equal(r.host.querySelector('[data-focused="true"]')?.getAttribute('data-pane'), 'side');
  // kept right away, with each pane's lines; the restored lines stand until the terminal has drawn them
  const [surface, record] = saved.records.at(-1);
  assert.equal(surface, 'bottom');
  assert.equal(record.active, 'two');
  assert.deepEqual(record.tabs[0].scrollback, { one: '$ npm test\nok' });
  terms[spawned().indexOf('one')].lines = ['$ npm test', 'ok', 'new output'];
  window.dispatchEvent(new Event('pagehide'));
  assert.deepEqual(saved.records.at(-1)[1].tabs[0].scrollback, { one: '$ npm test\nok\nnew output' });
  // a split is kept as it happens
  await act(async () => terms[spawned().indexOf('one')].keyHandler!(key({ key: 'd', code: 'KeyD', metaKey: true })));
  await settle(act);
  assert.equal(saved.records.at(-1)[1].tabs[0].layout.dir, 'row');
  // ⇧⌘W in a tab's last pane closes the tab
  const spawnedNow = spawned();
  const two = terms[spawnedNow.indexOf('two')];
  await act(async () => terms[spawnedNow.indexOf('side')].keyHandler!(key({ key: 'w', code: 'KeyW', metaKey: true, shiftKey: true })));
  await act(async () => two.keyHandler!(key({ key: 'w', code: 'KeyW', metaKey: true, shiftKey: true })));
  assert.deepEqual(
    [...r.host.querySelectorAll('.bottom-tab')].map((t) => t.textContent),
    ['one'],
  );
  // hiding the panel keeps the last lines of every pane
  terms[spawned().indexOf('one')].lines = ['$ npm test', 'ok', 'new output', 'last'];
  await r.unmount();
  assert.deepEqual(saved.records.at(-1)[1].tabs[0].scrollback.one, '$ npm test\nok\nnew output\nlast');
});

test('the panel saves on its timer and survives a bridge that cannot keep or read terminals', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  saved.takeError = new Error('no bridge');
  const r = await render(createElement(TerminalPanel, { cwd: '/w/app' }));
  await settle(act);
  assert.deepEqual(spawned().length, 1, 'a fresh shell when nothing comes back');
  const n = saved.records.length;
  t.mock.timers.tick(5000);
  assert.equal(saved.records.length, n, 'no new output: nothing sent');
  terms[0].lines = ['new'];
  t.mock.timers.tick(5000);
  assert.equal(saved.records.length, n + 1);
  terms[0].lines = ['newer'];
  saved.saveError = new Error('gone');
  assert.doesNotThrow(() => t.mock.timers.tick(5000));
  await r.unmount();
});

test('a machine with no ssh starts no shell when nothing comes back; one saved from before still comes back', async () => {
  const machine = { id: 'cloud:x', name: 'Cloud box', folder: '/w' };
  const r = await render(createElement(TerminalPanel, { cwd: '/w', machine }));
  await settle(act);
  assert.equal(spawned().length, 0);
  assert.equal(r.host.querySelector('[title="New terminal"]'), null);
  await r.unmount();
  saved.take = { active: 'k', tabs: [{ id: 'k', cwd: '/w', title: 'k', layout: { pane: 'k' }, focused: 'k', scrollback: {} }] };
  const back = await render(createElement(TerminalPanel, { cwd: '/w', machine }));
  await settle(act);
  assert.deepEqual(spawned(), ['k']);
  await back.unmount();
});

test('a panel unmounted before its kept tabs are read starts nothing', async () => {
  let release!: (v: unknown) => void;
  native.terminals.take = (() => new Promise((res) => (release = res))) as any;
  const r = await render(createElement(TerminalPanel, { cwd: '/w' }));
  await r.unmount();
  release(null);
  await settle(act);
  assert.equal(spawned().length, 0);
  native.terminals.take = async () => saved.take;
});

test('a panel gone before its read ends gives the record back; an unchanged record is not sent again', async () => {
  let release!: (v: unknown) => void;
  native.terminals.take = (() => new Promise((res) => (release = res))) as any;
  const r = await render(createElement(TerminalPanel, { cwd: '/w' }));
  await r.unmount();
  const record = {
    active: 'k',
    tabs: [
      { id: 'k', cwd: '/w', title: 'k', layout: { pane: 'k' }, focused: 'k', scrollback: { k: 'x' } },
      { id: 'g', cwd: '/home/me', missing: '/w/gone', title: 'g', layout: { pane: 'g' }, focused: 'g', scrollback: {} },
    ],
  };
  release(record);
  await settle(act);
  // given back as it was kept: the gone folder, not the home folder it would have started in
  const { missing: _, ...gone } = record.tabs[1];
  assert.deepEqual(saved.records, [['bottom', { active: 'k', tabs: [record.tabs[0], { ...gone, cwd: '/w/gone' }] }]]);
  native.terminals.take = async () => saved.take;
  saved.records.length = 0;
  const again = await render(createElement(TerminalPanel, { cwd: '/w' }));
  await settle(act);
  const n = saved.records.length;
  window.dispatchEvent(new Event('pagehide'));
  window.dispatchEvent(new Event('pagehide'));
  assert.equal(saved.records.length, n, 'nothing changed: nothing sent');
  await again.unmount();
});

test('a folder name with an escape sequence is shown as text, never run by the terminal', () => {
  assert.equal(
    restoredText('', '/x\x1b]0;pwn\x07\x9b6n', '/gone\x1b[6n'),
    '\x1b[2m── restored after restart: /gone[6n no longer exists, so this new shell started in /x]0;pwn6n ──\x1b[0m\r\n',
  );
});

test('closing the last tab keeps nothing, so showing the panel again opens a fresh shell', async () => {
  saved.take = {
    active: 'only',
    tabs: [{ id: 'only', cwd: '/w', title: 'only', layout: { pane: 'only' }, focused: 'only', scrollback: {} }],
  };
  // as App does: the panel goes as soon as the store says it is hidden, before its empty tab list is committed
  store.set({ bottomPanelOpen: true });
  const Host = () => (store.exports.useStore((s: any) => s.bottomPanelOpen) ? createElement(TerminalPanel, { cwd: '/w' }) : null);
  const r = await render(createElement(Host));
  await settle(act);
  await act(async () => (r.host.querySelector('.bottom-tab .icon-btn') as HTMLElement).click());
  await settle(act);
  assert.equal(r.host.querySelector('.bottom-panel'), null, 'the panel went with its last tab');
  assert.deepEqual(saved.records.at(-1), ['bottom', { active: null, tabs: [] }], 'its unmount sent no stale tab after it');
  await r.unmount();
  // a panel shown on its own keeps working once a new tab opens after its last one closed
  saved.take = {
    active: 'only',
    tabs: [{ id: 'only', cwd: '/w', title: 'only', layout: { pane: 'only' }, focused: 'only', scrollback: {} }],
  };
  const alone = await render(createElement(TerminalPanel, { cwd: '/w' }));
  await settle(act);
  await act(async () => (alone.host.querySelector('.bottom-tab .icon-btn') as HTMLElement).click());
  await act(async () => (alone.host.querySelector('[title="New terminal"]') as HTMLElement).click());
  await settle(act);
  assert.equal(saved.records.at(-1)[1].tabs.length, 1);
  await alone.unmount();
});

test('the panel keeps its newest lines as the window hides, while its poll is parked', async () => {
  const r = await render(createElement(TerminalPanel, { cwd: '/w/app' }));
  await settle(act);
  const n = saved.records.length;
  const state = (v: string) => Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
  terms[0].lines = ['before hiding'];
  state('visible');
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(saved.records.length, n, 'shown again: nothing to keep');
  state('hidden');
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(saved.records.length, n + 1);
  assert.deepEqual(Object.values(saved.records.at(-1)[1].tabs[0].scrollback), ['before hiding']);
  state('visible');
  await r.unmount();
});
