// The Close terminal pane key on a pinned side pane tab of one pane asks before the tab goes.
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { fakeStore, one, render } from './support/shell-panels-kit.ts';
import { stubStore } from './support/stubs.ts';
import { stubPanels } from './support/side-pane-panels.ts';

const store = fakeStore({ paneTabs: [], paneActive: null, paneFull: false, agentTabs: {}, segments: {} });
const calls: unknown[][] = [];
const exits: Record<string, () => void> = {};
let term: any = null;
const { createElement: h, act } = await import('react');
/** A stub panel: an element carrying its props (functions left out; all of them kept in `shownProps`). */
const shownProps: Record<string, any> = {};
const stub = (name: string, panel: string) => (props: any) =>
  h('section', {
    'data-stub': name,
    'data-panel': panel,
    'data-props': JSON.stringify((shownProps[panel] = props), (k, v) => (typeof v === 'function' ? undefined : v)),
  });
stubStore({ ...store.exports, chatOf: (id: string) => store.get().alias?.[id] ?? id });
mock.module('../src/components/panels/DiffPanel.tsx', { namedExports: { DiffPanel: stub('diff', 'DiffPanel') } });
stubPanels(stub, [
  ['panels/PlanPanel.tsx', { PlanPanel: 'plan' }],
  ['panels/ArtifactPanel.tsx', { ArtifactPanel: 'artifact' }],
]);
mock.module('../src/components/panels/files/RemoteFiles.tsx', {
  namedExports: { RemoteFilesPanel: stub('remote-files', 'RemoteFilesPanel'), RemoteFilePreview: stub('remote-file', 'RemoteFilePreview') },
});
mock.module('../src/components/panels/TerminalPanel.tsx', {
  namedExports: {
    TermView: (p: any) => {
      exits[p.tab.id] = () => p.onExit(0);
      term = p;
      return h('section', {
        'data-stub': 'term',
        'data-panel': 'TermView',
        'data-visible': String(p.visible),
        'data-props': JSON.stringify(p, (k, v) => (typeof v === 'function' ? undefined : v)),
      });
    },
  },
});
mock.module('../src/session/harness/claude.ts', {
  namedExports: {
    recheckClaude: async () => {
      calls.push(['recheckClaude']);
    },
  },
});
const { SidePane } = await import('../src/components/panels/SidePane.tsx');
// The pane springs its width with element.animate (usePaneSpring, tested in paneSpring.test.ts). happy-dom's
// Animation rejects `finished` unhandled when cancelled, where browsers mark that rejection handled: an inert stand-in.
(globalThis as any).HTMLElement.prototype.animate = () => ({ cancel: () => undefined });

const observers: { cb: () => void; disconnected: boolean }[] = [];
(globalThis as any).ResizeObserver = class {
  entry: { cb: () => void; disconnected: boolean };
  constructor(cb: () => void) {
    this.entry = { cb, disconnected: false };
    observers.push(this.entry);
  }
  observe() {}
  disconnect() {
    this.entry.disconnected = true;
  }
};

beforeEach(() => {
  calls.length = 0;
  store.calls.length = 0;
  observers.length = 0;
  (window as any).innerWidth = 1600;
});
/** One animation frame: a drag shows its width once per frame (src/lib/edgeDrag.ts). */
const _frame = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));
const _props = (host: ParentNode, name: string) =>
  JSON.parse(one(host as HTMLElement, `[data-stub="${name}"]`).getAttribute('data-props')!);
const _stubs = (host: ParentNode) => [...host.querySelectorAll('[data-stub]')].map((e) => e.getAttribute('data-stub'));

test('the close pane key on a pinned terminal tab asks before the tab goes', async () => {
  store.set({ paneActive: 'a', paneTabs: [{ id: 'a', kind: 'terminal', title: 'zsh', pinned: true }] });
  const asked: string[] = [];
  let agree = false;
  window.confirm = (question?: string) => {
    asked.push(question!);
    return agree;
  };
  const view = await render(h(SidePane, { cwd: '/repo', threadId: null }));
  await act(async () => term.onShortcut('close-terminal-pane'));
  assert.deepEqual(store.calls, []);
  agree = true;
  await act(async () => term.onShortcut('close-terminal-pane'));
  assert.deepEqual(store.calls, [['closePaneTab', 'a']]);
  assert.deepEqual(asked, ['Close pinned tab?', 'Close pinned tab?']);
  await act(async () => view.root.unmount());
});
