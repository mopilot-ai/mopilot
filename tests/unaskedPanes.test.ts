// The side pane's terminals and the keyboard (#6766): one the person shows knows that they asked for it; one that comes on screen by a change nobody
// asked for (an agent's tool, a turn's end, a shell that ended) knows that they didn't. What a terminal does with it: termViewTransport.test.ts, terminalSplitUI.test.ts.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { fakeStore, render } from './support/shell-panels-kit.ts';
import { stubStore } from './support/stubs.ts';
import { stubPanels } from './support/side-pane-panels.ts';

const terminal = (id: string) => ({ id, kind: 'terminal', title: 'zsh' });
const page = { id: 'page', kind: 'browser' };
const store = fakeStore({
  route: { name: 'thread', id: 't1' },
  paneTabs: [],
  paneActive: '',
  diffPanel: { open: true },
  paneFull: false,
  agentTabs: {},
  segments: {},
});
const close = (id: string) =>
  store.set((s: any) => {
    const paneTabs = s.paneTabs.filter((t: any) => t.id !== id);
    return { paneTabs, paneActive: s.paneActive === id ? paneTabs.at(-1).id : s.paneActive };
  });
const { createElement: h, act, useEffect } = await import('react');
stubStore({ ...store.exports, closePaneTab: close, chatOf: (id: string) => id });
stubPanels(() => () => null, [['panels/DiffPanel.tsx', { DiffPanel: 'diff' }]]);
/** Each terminal that came on screen, and whether it was told that the person asked for it. */
const came: [string, boolean][] = [];
const ends: Record<string, () => void> = {};
function TermView(p: any) {
  ends[p.tab.id] = () => p.onExit(0, false);
  useEffect(() => {
    if (p.visible) came.push([p.tab.id, p.asked()]);
  }, [p.visible]);
  return h('input', { 'data-term': p.tab.id });
}
mock.module('../src/components/panels/TerminalPanel.tsx', { namedExports: { TermView } });
mock.module('../src/session/harness/claude.ts', { namedExports: { recheckClaude: async () => undefined } });
const { SidePane } = await import('../src/components/panels/SidePane.tsx');
const { unasked, followPaneChanges } = await import('../src/store/unaskedPanes.ts');
followPaneChanges();
(globalThis as any).HTMLElement.prototype.animate = () => ({ cancel: () => undefined });
(globalThis as any).ResizeObserver = class {
  observe() {}
  disconnect() {}
};

const change = async (run: () => void) => {
  came.length = 0;
  await act(async () => run());
  return came;
};

test('a terminal knows whether the person or something else brought it on screen', async () => {
  store.set({ paneTabs: [terminal('a'), terminal('b'), page], paneActive: 'page' });
  const r = await render(h(SidePane, { cwd: '/repo', threadId: 't1' }));
  assert.deepEqual(await change(() => unasked(() => store.set({ paneActive: 'a' }))), [['a', false]]);
  assert.deepEqual(await change(() => store.set({ paneActive: 'page' })), []);
  assert.deepEqual(await change(() => store.set({ paneActive: 'a' })), [['a', true]], 'the person goes back to it');
  // the agent's page closes as its turn ends: the terminal left in front was not asked for
  store.set({ paneTabs: [terminal('a'), terminal('b'), page], paneActive: 'page' });
  await act(async () => undefined);
  assert.deepEqual(await change(() => unasked(() => close('page'))), [['b', false]]);
  await r.unmount();
});

test('a tab whose shell ends by itself leaves the keyboard alone in the next one, unless the person was in it', async () => {
  const at = (id: string) => (r.host.querySelector(`[data-term="${id}"]`) as HTMLInputElement).focus();
  store.set({ paneTabs: [terminal('a'), terminal('b'), terminal('c')], paneActive: 'c' });
  const r = await render(h(SidePane, { cwd: '/repo', threadId: 't1' }));
  const message = document.body.appendChild(document.createElement('textarea'));
  message.focus();
  assert.deepEqual(await change(() => ends.c()), [['b', false]]);
  at('b');
  assert.deepEqual(await change(() => ends.b()), [['a', true]]);
  message.remove();
  await r.unmount();
});
