// Which chat takes the notes on a picture in the side pane: a side chat's own, and the pane's chat in the file viewer.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { fakeStore, render } from './support/shell-panels-kit.ts';
import { stubStore } from './support/stubs.ts';

const store = fakeStore({
  paneTabs: [] as object[],
  paneActive: null as string | null,
  paneFull: false,
  agentTabs: {},
  segments: {},
  threads: { a: { cwd: '/srv' } },
});
const { createElement: h, act, useContext } = await import('react');
stubStore({ ...store.exports, chatOf: (id: string) => id });
const { AgentChatContext } = await import('../src/components/agents/AgentChatContext.ts');
const { useNotesTarget } = await import('../src/components/ui/notes/notesTarget.ts');
const { composerOpened } = await import('../src/lib/composerPresence.ts');
const Offer = () => h('output', null, useNotesTarget()?.chatId ?? 'none');
// a transcript names its chat to what it shows, as TranscriptView does
const Thread = ({ threadId }: { threadId: string }) => h(AgentChatContext.Provider, { value: threadId }, h(Offer));
const Outside = () => h('output', null, useContext(AgentChatContext) || h(Offer));
mock.module('../src/components/thread/ThreadView.tsx', { namedExports: { ThreadView: Thread } });
mock.module('../src/components/panels/FilesPanel.tsx', { namedExports: { FilesPanel: Outside, FilePreview: Outside } });
mock.module('../src/components/composer/Composer.tsx', { namedExports: { Composer: () => null } });
mock.module('../src/lib/chatMachine.ts', { namedExports: { useChatMachine: () => ({ machine: null, pending: false }) } });
for (const name of ['DiffPanel', 'PlanPanel', 'SkillPanel', 'BrowserPanel', 'ArtifactPanel', 'OutputsPanel', 'UsagePanel'])
  mock.module(`../src/components/panels/${name}.tsx`, { namedExports: { [name]: () => null } });
mock.module('../src/components/tasks/TasksTab.tsx', { namedExports: { TasksTab: () => null } });
mock.module('../src/components/panels/TerminalPanel.tsx', { namedExports: { TermView: () => null } });
const { SidePane } = await import('../src/components/panels/SidePane.tsx');
(globalThis as any).HTMLElement.prototype.animate = () => ({ cancel: () => undefined });
(globalThis as any).ResizeObserver = class {
  observe() {}
  disconnect() {}
};

test("a side chat's pictures go to it, a read-only one offers nothing, and the file viewer goes to the pane's chat", async (t) => {
  t.after(composerOpened('a'));
  t.after(composerOpened('b'));
  const shown = async (tab: object) => {
    await act(() => store.set({ paneActive: 'x', paneTabs: [{ id: 'x', ...tab }] }));
    const r = await render(h(SidePane, { cwd: '/srv', threadId: 'a' }));
    const text = r.host.querySelector('output')!.textContent;
    await r.unmount();
    return text;
  };
  assert.equal(await shown({ kind: 'chat', threadId: 'b' }), 'b');
  assert.equal(await shown({ kind: 'chat', threadId: 'subagent', readOnly: true }), 'none');
  assert.equal(await shown({ kind: 'files' }), 'a');
  assert.equal(await shown({ kind: 'file', path: '/srv/x.png' }), 'a');
});
